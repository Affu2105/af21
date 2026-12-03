# Deploy Peopleboard on EC2 with Docker Compose

This deployment builds the frontend and backend images on the EC2 instance. The browser reaches only Nginx on port 80 (or HTTPS through a load balancer); Nginx proxies `/api` to the backend over Docker's private Compose network. PostgreSQL remains on Amazon RDS and is not run in a container.

## 1. AWS network setup

Create or choose an Ubuntu Server 24.04 LTS EC2 instance in the same VPC as the RDS database. A small test instance can use a `t3.small`; choose capacity appropriate to your usage.

Create an EC2 security group with inbound rules:

| Port | Source | Use |
| --- | --- | --- |
| 22 | Your current public IP `/32` only | SSH administration |
| 80 | `0.0.0.0/0` and `::/0` | Temporary HTTP smoke test, or public traffic if TLS is terminated upstream |
| 443 | `0.0.0.0/0` and `::/0` | HTTPS through a configured load balancer/reverse proxy |

Do not expose ports 5000 or 5432 to the internet. In the RDS security group, add inbound PostgreSQL TCP 5432 with the EC2 security group as the source. Keep RDS private; do not use a laptop IP or `0.0.0.0/0` for production database access. Ensure the EC2 instance has outbound access to the RDS subnet and DNS.

For a production service, put an Application Load Balancer with an ACM TLS certificate in front of EC2. Do not send real passwords over public HTTP. Set `CORS_ORIGIN` to the final HTTPS site origin, for example `https://people.example.com`.

## 2. Install Docker on EC2

SSH into the EC2 instance, then run:

```bash
sudo apt-get update
sudo apt-get install -y docker.io docker-compose-v2 git postgresql-client
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"
```

Log out and reconnect so group membership takes effect. Verify:

```bash
docker --version
docker compose version
```

## 3. Get the application source onto EC2

Push this project to a private Git repository, then on EC2:

```bash
git clone <YOUR_PRIVATE_REPOSITORY_URL> employee-management-system
cd employee-management-system
```

Alternatively, copy the project to the instance using your approved file transfer method. Do not transfer `node_modules`, `dist`, or `.env` from a developer machine.

## 4. Configure deployment environment

Create the server-only environment file and lock down permissions:

```bash
cp .env.example .env
chmod 600 .env
nano .env
```

Set production values. Do not use the example values:

```env
NODE_ENV=production
PORT=5000
DB_HOST=<private-rds-endpoint>
DB_PORT=5432
DB_NAME=employee_management
DB_USER=<least-privilege-app-user>
DB_PASSWORD=<database-password>
DB_SSL=true
JWT_SECRET=<long-random-secret-at-least-32-characters>
CORS_ORIGIN=https://people.example.com
FRONTEND_PORT=80
```

Generate a JWT secret on EC2 with `openssl rand -hex 48`, then paste the output into `.env`. The frontend API URL is same-origin `/api`; do not set it to `localhost` or the backend container name. Keep `.env` out of Git and do not paste credentials into chat or logs.

The app account needs the required database table privileges. Run the schema as a database administrator if your application user cannot create tables.

## 5. Initialize RDS tables

From the project directory on EC2, where the RDS security group allows the EC2 security group, load environment variables and apply SQL. The sample seed step is optional:

```bash
set -a
. ./.env
set +a
PGPASSWORD="$DB_PASSWORD" psql "host=$DB_HOST port=$DB_PORT dbname=$DB_NAME user=$DB_USER sslmode=require" -v ON_ERROR_STOP=1 -f database/schema.sql
PGPASSWORD="$DB_PASSWORD" psql "host=$DB_HOST port=$DB_PORT dbname=$DB_NAME user=$DB_USER sslmode=require" -v ON_ERROR_STOP=1 -f database/auth.sql
PGPASSWORD="$DB_PASSWORD" psql "host=$DB_HOST port=$DB_PORT dbname=$DB_NAME user=$DB_USER sslmode=require" -v ON_ERROR_STOP=1 -f database/seed.sql
unset PGPASSWORD
```

If the tables have already been created, these scripts are safe to rerun; the seed script skips employee IDs that already exist. Verify with:

```bash
PGPASSWORD="$DB_PASSWORD" psql "host=$DB_HOST port=$DB_PORT dbname=$DB_NAME user=$DB_USER sslmode=require" -c "SELECT COUNT(*) FROM employees;"
PGPASSWORD="$DB_PASSWORD" psql "host=$DB_HOST port=$DB_PORT dbname=$DB_NAME user=$DB_USER sslmode=require" -c "SELECT COUNT(*) FROM users;"
unset PGPASSWORD
```

## 6. Build and start the containers

With `FRONTEND_PORT=80` set in `.env`:

```bash
docker compose up -d --build
docker compose ps
docker compose logs --tail=100 backend frontend
```

Wait for the backend to show `healthy`. The container health check uses `/api/ready`, which verifies the database connection, so a broken RDS route or missing credentials is reported as unhealthy. `/api/health` is a process liveness check. Open `http://<EC2_PUBLIC_IP>/` for a temporary smoke test, or the HTTPS domain after TLS is configured. Create the first administrator at `/signup`.

The backend has no host-published port. Browser API requests go to `http(s)://<same-host>/api`, and Nginx forwards them internally to `backend:5000`.

## 7. Update and operate

To deploy a code update after pushing it to the repository:

```bash
cd employee-management-system
git pull
docker compose up -d --build
docker compose ps
docker compose logs --tail=100 backend frontend
```

Other useful commands:

```bash
docker compose logs -f backend
docker compose restart backend
docker compose down
```

`docker compose down` removes the containers, not the external RDS data.

## Troubleshooting

- Backend is unhealthy: inspect `docker compose logs backend`; verify `DB_HOST`, database name/user/password, RDS SG ingress from the EC2 SG on 5432, and that the RDS instance is available.
- Nginx returns 502 for `/api`: check `docker compose ps`; backend must be running on the Compose network.
- Browser requests to localhost fail: rebuild using the checked-in Dockerfile. It defaults to same-origin `/api`; no `localhost:5000` URL should be baked into the bundle.
- Direct access to port 5000 fails: this is intentional. Use the website's `/api` route through Nginx.
- Signup fails because `users` is missing: execute `database/auth.sql` against `employee_management`.
- Direct HTTP works but HTTPS does not: configure the ALB listener, ACM certificate, target group, and DNS record; allow EC2 traffic only from the ALB security group in production.
