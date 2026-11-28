export const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
export async function request(path:string, init?:RequestInit){const res=await fetch(`${API}${path}`,init);if(!res.ok){const msg=await res.text();throw new Error(msg.replace(/^"|"$/g,''))}return res.json()}
