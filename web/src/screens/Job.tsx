import { useEffect, useRef, useState } from "react";
import { useData } from "../useData.ts";
import { IconCamera, IconChevronLeft, IconChevronRight, IconClose } from "../components/Icons.tsx";

interface Room {
  name: string;
  photos: string[];
}

export default function Job() {
  const { data } = useData("/api/job");
  const [selectedRoom, setSelectedRoom] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const galleryRef = useRef<HTMLDivElement | null>(null);

  const rooms: Room[] = data?.job?.rooms ?? [];
  const activeRoom = rooms.find((r) => r.name === selectedRoom) ?? null;

  useEffect(() => {
    if (selectedRoom && galleryRef.current) {
      galleryRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [selectedRoom]);

  useEffect(() => {
    if (lightboxIdx === null || !activeRoom) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightboxIdx(null);
      else if (e.key === "ArrowRight") setLightboxIdx((i) => (i === null ? null : (i + 1) % activeRoom.photos.length));
      else if (e.key === "ArrowLeft") setLightboxIdx((i) => (i === null ? null : (i - 1 + activeRoom.photos.length) % activeRoom.photos.length));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightboxIdx, activeRoom]);

  if (!data) {
    return (
      <section className="skeleton-stack" aria-label="Loading job">
        <div className="skeleton-card" />
        <div className="skeleton-card" />
        <div className="skeleton-card" />
      </section>
    );
  }

  const totalPhotos = rooms.reduce((sum, r) => sum + r.photos.length, 0);
  const galleryPhotos = activeRoom ? (showAll ? activeRoom.photos : activeRoom.photos.slice(0, 16)) : [];

  return (
    <section className="group-section">
      <div className="page-head">
        <div>
          <h1 className="page-title">Job rooms</h1>
          <p className="page-desc">
            Select a room to browse its intake photos. Open-license CC BY 2.0 sample photos ({totalPhotos} total across {rooms.length} rooms); no client photos.
          </p>
        </div>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <span className="kpi-label">Rooms indexed</span>
          <strong className="kpi-value">{rooms.length}</strong>
          <span className="kpi-hint">Grouped by location</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Intake photos</span>
          <strong className="kpi-value">{totalPhotos}</strong>
          <span className="kpi-hint">CC BY 2.0 sample set</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Pipeline status</span>
          <strong className="kpi-value">Ready</strong>
          <span className="kpi-hint">Select a room below to inspect</span>
        </div>
      </div>

      <div className="room-grid">
        {rooms.map((r) => {
          const isSelected = r.name === selectedRoom;
          const cover = r.photos[0];
          return (
            <button
              key={r.name}
              type="button"
              className={`room-card${isSelected ? " selected" : ""}`}
              onClick={() => {
                setSelectedRoom(isSelected ? null : r.name);
                setShowAll(false);
                setLightboxIdx(null);
              }}
            >
              <div className="room-cover-wrap">
                {cover && <img className="room-cover" src={`/${cover}`} alt={`${r.name} cover`} loading="lazy" />}
                <span className="room-count-pill">
                  <IconCamera size={13} />
                  {r.photos.length} photos
                </span>
              </div>
              <div className="room-body">
                <div>
                  <h2 className="room-name">{r.name}</h2>
                  <p className="room-sub">{isSelected ? "Showing gallery below" : "Click to inspect photos"}</p>
                </div>
                <span className="room-action">
                  {isSelected ? "Hide" : "Open"}
                  <IconChevronRight size={16} />
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {activeRoom && (
        <div ref={galleryRef} className="card gallery-panel" aria-label={`${activeRoom.name} gallery`}>
          <div className="gallery-head">
            <div>
              <h2 className="room-name">{activeRoom.name} gallery</h2>
              <p className="room-sub">
                Showing {galleryPhotos.length} of {activeRoom.photos.length} photos. Click any frame to enlarge.
              </p>
            </div>
            <div className="item-actions">
              {activeRoom.photos.length > 16 && (
                <button type="button" className="btn btn-sm" onClick={() => setShowAll((v) => !v)}>
                  {showAll ? "Show fewer" : `Show all ${activeRoom.photos.length}`}
                </button>
              )}
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setSelectedRoom(null)}>
                <IconClose size={15} />
                Close
              </button>
            </div>
          </div>

          <div className="gallery-grid">
            {galleryPhotos.map((p, idx) => (
              <button
                key={p}
                type="button"
                className="gallery-tile"
                onClick={() => setLightboxIdx(idx)}
                aria-label={`Open photo ${idx + 1} in ${activeRoom.name}`}
              >
                <img src={`/${p}`} alt={`${activeRoom.name} item ${idx + 1}`} loading="lazy" />
                <span className="gallery-index">#{idx + 1}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {lightboxIdx !== null && activeRoom && (
        <div className="backdrop" role="dialog" aria-modal="true" aria-label="Photo viewer" onClick={() => setLightboxIdx(null)}>
          <div className="lightbox" onClick={(e) => e.stopPropagation()}>
            <div className="lightbox-stage">
              <img src={`/${activeRoom.photos[lightboxIdx]}`} alt={`${activeRoom.name} photo ${lightboxIdx + 1}`} />
            </div>
            <div className="lightbox-bar">
              <div>
                <strong>{activeRoom.name}</strong>{" "}
                <span className="muted">· Photo {lightboxIdx + 1} of {activeRoom.photos.length}</span>
              </div>
              <div className="item-actions">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setLightboxIdx((lightboxIdx - 1 + activeRoom.photos.length) % activeRoom.photos.length)}
                  aria-label="Previous photo"
                >
                  <IconChevronLeft size={16} />
                  Prev
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setLightboxIdx((lightboxIdx + 1) % activeRoom.photos.length)}
                  aria-label="Next photo"
                >
                  Next
                  <IconChevronRight size={16} />
                </button>
                <button type="button" className="btn btn-sm btn-primary" onClick={() => setLightboxIdx(null)}>
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
