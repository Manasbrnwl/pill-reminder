import { demoRequest } from "./demo";

// Set VITE_API_URL to the backend's origin, e.g. https://api.example.com (taste-skill-ignore: reserved domain)
// Without it the app runs on sample data (see lib/demo.js).
const BASE = (import.meta.env.VITE_API_URL || "").replace(/\/+$/, "");
export const SAMPLE = !BASE;

const TOKEN_KEY = "mr.token";
export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (token) => (token ? localStorage.setItem(TOKEN_KEY, token) : localStorage.removeItem(TOKEN_KEY));

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Plain words for the bare status codes some endpoints return.
const FALLBACK = {
  400: "That didn't look right. Check the details and try again.",
  401: "Your session has ended. Sign in again.",
  403: "You don't have access to that.",
  404: "We couldn't find that.",
  409: "That changed somewhere else. Refresh and try again.",
  410: "That option is no longer available.",
  503: "The server is busy. Try again in a minute.",
};

export async function request(method, path, body) {
  if (SAMPLE) {
    try {
      return await demoRequest(method, `/api${path}`, body);
    } catch (error) {
      throw new ApiError(error.status || 500, error.message);
    }
  }

  let response;
  try {
    response = await fetch(`${BASE}/api${path}`, {
      method,
      headers: {
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, "Couldn't reach the server. Check your connection.");
  }

  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }

  if (response.status === 401 && getToken()) {
    setToken(null);
    window.dispatchEvent(new Event("mr:signed-out"));
  }
  if (!response.ok) {
    throw new ApiError(response.status, data?.message || FALLBACK[response.status] || "Something went wrong on the server.");
  }
  return data;
}

export const api = {
  get: (path) => request("GET", path),
  post: (path, body = {}) => request("POST", path, body),
  put: (path, body = {}) => request("PUT", path, body),
  del: (path) => request("DELETE", path),
};
