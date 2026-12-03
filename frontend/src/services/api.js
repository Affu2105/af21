import axios from 'axios';

export const api = axios.create({ baseURL: import.meta.env.VITE_API_URL || '/api', timeout: 10000, headers: { 'Content-Type': 'application/json' } });

api.interceptors.request.use((request) => {
	const session = JSON.parse(localStorage.getItem('peopleboard_session') || 'null');
	if (session?.token) request.headers.Authorization = `Bearer ${session.token}`;
	return request;
});

api.interceptors.response.use(
	(response) => response,
	(error) => {
		if (error.response?.status === 401) {
			localStorage.removeItem('peopleboard_session');
			if (!window.location.pathname.startsWith('/login') && !window.location.pathname.startsWith('/signup')) {
				window.location.assign('/login');
			}
		}
		return Promise.reject(error);
	}
);
