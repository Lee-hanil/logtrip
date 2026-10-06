import { type Partner } from "@/types";

export const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:4000";

export async function fetchPartners(): Promise<Partner[]> {
  const res = await fetch(`${BACKEND_URL}/partners`);
  if (!res.ok) throw new Error(`partners ${res.status}`);
  return res.json();
}
