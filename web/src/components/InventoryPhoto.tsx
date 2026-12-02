import { useData } from "../useData.ts";

interface PhotoProps {
  photo: string;
  alt: string;
}

export function InventoryPhoto({ photo, alt }: PhotoProps) {
  const storedPath = /^(?:\/api\/job\/photos\/)?(photo-[a-zA-Z0-9_-]+)$/.exec(photo);
  return storedPath
    ? <StoredPhoto path={`/api/job/photos/${storedPath[1]}`} alt={alt} />
    : <img className="item-thumb" src={`/${photo.replace(/^\/+/, "")}`} alt={alt} loading="lazy" />;
}

function StoredPhoto({ path, alt }: { path: string; alt: string }) {
  const { data, error } = useData<{ content_type?: string; bytes_base64?: string }>(path);
  if (!data?.bytes_base64) return <span className="item-thumb muted">{error ? "Photo unavailable" : "Loading photo…"}</span>;
  return <img className="item-thumb" src={`data:${data.content_type === "image/png" ? "image/png" : "image/jpeg"};base64,${data.bytes_base64}`} alt={alt} loading="lazy" />;
}
