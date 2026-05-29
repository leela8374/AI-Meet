const API_BASE = 'http://localhost:5000/api';

const API = {
  async request(method, path, body = null, auth = true) {
    const headers = { 'Content-Type': 'application/json' };
    if (auth) {
      const token = localStorage.getItem('token');
      if (token) headers['Authorization'] = `Bearer ${token}`;
    }
    const opts = { method, headers };
    if (body) opts.body = JSON.stringify(body);
    try {
      const res = await fetch(API_BASE + path, opts);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Request failed');
      return data;
    } catch (e) {
      throw e;
    }
  },
  get: (path, auth=true) => API.request('GET', path, null, auth),
  post: (path, body, auth=true) => API.request('POST', path, body, auth),
  put: (path, body, auth=true) => API.request('PUT', path, body, auth),
  delete: (path, auth=true) => API.request('DELETE', path, null, auth),
};
