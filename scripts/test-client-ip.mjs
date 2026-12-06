// Test scripts make many requests from 127.0.0.1. The server trusts X-Real-IP from loopback (as it does
// from nginx), so give every request its own made-up client address. The requests then look like distinct
// clients and stay clear of the per-IP rate limits (T-06). Import this before making requests.
const realFetch = globalThis.fetch;
export const randomClientIp = () => `203.0.${Math.floor(Math.random() * 256)}.${1 + Math.floor(Math.random() * 254)}`;
globalThis.fetch = (url, init = {}) => realFetch(url, { ...init, headers: { "x-real-ip": randomClientIp(), ...(init.headers ?? {}) } });
