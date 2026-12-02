import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { useData } from "../useData.ts";
import { post } from "../api.ts";
import { clean, fmtDateTime, fmtTimeRange, type ClaimData } from "../claim.ts";
import { placardDataUrl, type OpsData, type RoomPlacardView } from "../ops.ts";
import { REQUIRED_EXTERIOR_STILLS, shownPhotoType } from "../exterior-stills.ts";
import { IconCamera, IconChevronLeft, IconChevronRight, IconClose, IconMail, IconPin, IconTag } from "../components/Icons.tsx";

interface Room {
  name: string;
  photos: string[];
}

function fmtGps(lat: number | null | undefined, lng: number | null | undefined, fictional: boolean): string {
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) return "Not recorded";
  const n = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  return fictional ? `${n} (fictional GPS — not a live device fix)` : n;
}

export default function Job() {
  const { data } = useData("/api/job");
  const { data: claim } = useData<ClaimData>("/api/claim");
  const { data: ops, reload: reloadOps } = useData<OpsData>("/api/ops");
  const [selectedRoom, setSelectedRoom] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const galleryRef = useRef<HTMLDivElement | null>(null);

  const rooms: Room[] = data?.job?.rooms ?? [];
  const activeRoom = rooms.find((r) => r.name === selectedRoom) ?? null;
  const activePlacard = ops?.placards.find((p) => p.room === selectedRoom) ?? null;
  const appointment = claim?.schedule.inspection_appointment;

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
  const postedPlacards = ops?.placards.filter((p) => p.on_record).length ?? 0;
  const exteriorComplete = Boolean(
    ops?.exterior?.address_verification.address_confirmed && (ops.exterior.photos?.length ?? 0) >= 6,
  );
  const exteriorStarted = Boolean(
    ops?.exterior?.address_verification.address_confirmed || (ops?.exterior?.photos?.length ?? 0) > 0,
  );
  const exteriorBadge = exteriorComplete ? "Complete" : exteriorStarted ? "In progress" : "Not started";

  return (
    <section className="group-section">
      <div className="page-head">
        <div>
          <h1 className="page-title">Job rooms</h1>
          <p className="page-desc">
            Exterior-first gate first: required driveway / loading access, address, and entry photos with time and date.
            Assignment intake, the inspection appointment, room placards, and staging teams are additions beyond the Lovable PackOut app, kept on this Job screen.
            {totalPhotos > 0
              ? <>Open-license CC BY 2.0 sample photos ({totalPhotos} total across {rooms.length} rooms, from photos/manifest.csv); no client photos.</>
              : <>This job has no photos yet. Capture starts with the exterior gate below.</>}
          </p>
        </div>
      </div>

      {ops?.exterior && (
        <section className="card card-pad" aria-label="Exterior photos and address verification" data-testid="exterior-gate">
          <header className="info-card-head">
            <span className="info-card-icon"><IconPin size={17} /></span>
            <h2 className="info-card-title">Exterior photos and address verification</h2>
            <span className={exteriorComplete ? "badge badge-success" : "badge"}>{exteriorBadge}</span>
          </header>
          <p className="page-desc" style={{ margin: 0 }}>
            Required for a single-family house before interior work. These stills are licensed CC BY 2.0 samples standing in for the six required types — they are not photos of the fictional loss address, and they do not support a coverage or causation conclusion.
          </p>

          {!exteriorComplete && (
            <ExteriorGateForm
              photos={ops.exterior.photos ?? []}
              confirmed={ops.exterior.address_verification.address_confirmed}
              onSaved={() => reloadOps()}
            />
          )}
          <dl className="kv">
            <div><dt>Property type</dt><dd>Single-family house</dd></div>
            <div><dt>Address confirmed</dt><dd>{ops.exterior.address_verification.address_confirmed ? "Yes" : "No"}{ops.exterior.address_verification.confirmed_by ? ` by ${clean(ops.exterior.address_verification.confirmed_by)}` : ""}{ops.exterior.address_verification.confirmed_at ? ` at ${fmtDateTime(ops.exterior.address_verification.confirmed_at)}` : ""}</dd></div>
            <div><dt>Crew arrival</dt><dd>{fmtDateTime(ops.exterior.address_verification.crew_arrival_at)}</dd></div>
            <div><dt>GPS</dt><dd>{fmtGps(ops.exterior.address_verification.gps_lat, ops.exterior.address_verification.gps_lng, ops.exterior.address_verification.gps_is_fictional)}</dd></div>
            <div><dt>Discrepancy</dt><dd>{ops.exterior.address_verification.discrepancy_flag ? "Flagged" : "None recorded"}</dd></div>
          </dl>
          <div className="exterior-grid">
            {(ops.exterior.photos ?? []).map((photo) => (
              <figure className="exterior-tile" key={photo.photo_type}>
                <img src={"/" + photo.photo} alt={photo.label + " (licensed stand-in still)"} width={320} height={240} />
                <figcaption>
                  <strong>{photo.label}</strong>
                  {photo.is_required ? <span className="pill">Required</span> : null}
                  <span className="muted">{fmtDateTime(photo.captured_at)}</span>
                  <span className="muted">{fmtGps(photo.gps_lat ?? 0, photo.gps_lng ?? 0, photo.gps_is_fictional)}</span>
                </figcaption>
              </figure>
            ))}
          </div>
          <p className="muted small">{clean(ops.exterior.address_verification.notes)}</p>
          {exteriorComplete && (
            <RoomPhotoForm onSaved={() => reloadOps()} />
          )}
        </section>
      )}

      {ops && (
        <div className="flow-stack">
          <p className="addition-note">The cards below — assignment email, inspection appointment, room placards, and staging locations with teams — are additions beyond the Lovable PackOut app, kept on this Job screen for the seven-screen demo.</p>
          <section className="card card-pad" aria-label="Assignment intake">
            <header className="info-card-head">
              <span className="info-card-icon"><IconMail size={17} /></span>
              <h2 className="info-card-title">Assignment intake</h2>
              <span className="badge badge-success">{ops.intake.status}</span>
              <span className="mock-tag">MOCK</span>
            </header>
            <p className="page-desc" style={{ margin: 0 }}>
              Fictional sample assignment email imported into the claim record. A person confirmed every field
              ({clean(ops.intake.confirmed_by)}, {fmtDateTime(ops.intake.confirmed_at)}). There is no live mailbox.
            </p>
            <p className="materials-note">
              <span className="item-field-label">Subject:</span> {ops.intake.subject}
            </p>
            <pre className="email-preview">{ops.intake.raw_email.trim()}</pre>
            <ul className="confirm-list">
              {ops.intake.confirmations.map((row) => (
                <li key={row.field}>
                  <span className="confirm-field">{row.field.replace(/_/g, " ")}</span>
                  <span>{clean(row.edited_value ?? row.parsed_value)}{row.confirmed ? " · confirmed" : " · pending"}</span>
                </li>
              ))}
            </ul>
          </section>

          <div className="flow-grid">
            {appointment && (
              <section className="card card-pad" aria-label="Inspection appointment">
                <header className="info-card-head">
                  <span className="info-card-icon"><IconPin size={17} /></span>
                  <h2 className="info-card-title">Inspection appointment</h2>
                  <span className="badge badge-teal">{appointment.status}</span>
                </header>
                <p className="materials-note"><strong>{fmtTimeRange(appointment.starts_at, appointment.ends_at)}</strong></p>
                <p className="materials-note">With {clean(appointment.with)} at {clean(appointment.location)}.</p>
                <p className="materials-note">{clean(appointment.notes)}</p>
              </section>
            )}

            <section className="card card-pad" aria-label="Staging locations">
              <header className="info-card-head">
                <span className="info-card-icon"><IconPin size={17} /></span>
                <h2 className="info-card-title">Staging locations</h2>
                <span className="mock-tag">MOCK</span>
              </header>
              <p className="page-desc" style={{ margin: "0 0 8px" }}>
                Fictional teams, each assigned to a separate staging location.
              </p>
              <ul className="staging-list">
                {ops.staging.map((s) => (
                  <li key={s.id} className="staging-item">
                    <h3>{clean(s.name)} · {clean(s.team_name)}</h3>
                    <p className="materials-note">Lead: {clean(s.lead)}. Crew: {s.members.map(clean).join(", ")}.</p>
                    <p className="materials-note">Rooms: {s.rooms.join(", ")}.</p>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </div>
      )}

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
          <span className="kpi-label">Room placards on record</span>
          <strong className="kpi-value">{postedPlacards}</strong>
          <span className="kpi-hint">Stay until packout is complete</span>
        </div>
      </div>

      <div className="room-grid">
        {rooms.map((r) => {
          const isSelected = r.name === selectedRoom;
          const cover = r.photos[0];
          const placard = ops?.placards.find((p: RoomPlacardView) => p.room === r.name);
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
                {placard?.on_record && (
                  <span className="room-placard-pill">
                    <IconTag size={12} />
                    Placard on record
                  </span>
                )}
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

          {activePlacard?.svg && (
            <figure className="placard-frame">
              <img className="placard-image" src={placardDataUrl(activePlacard.svg)} alt={`MOCK placard for ${activePlacard.room}`} />
              <figcaption className="placard-caption">
                {activePlacard.placard_id} captured {fmtDateTime(activePlacard.captured_at)}.
                Generated MOCK sign, not a photo of a real house.
                {activePlacard.on_record ? " Stays on record until packout is complete." : " Released after packout was complete."}
              </figcaption>
            </figure>
          )}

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

function toCentralOffset(local: string): string {
  const trimmed = local.trim();
  if (/[+-]\d{2}:\d{2}$/.test(trimmed) || trimmed.endsWith("Z")) return trimmed;
  const withSec = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(trimmed) ? `${trimmed}:00` : trimmed;
  return `${withSec}-06:00`;
}

function ExteriorGateForm({
  photos,
  confirmed,
  onSaved,
}: {
  photos: { photo_type: string }[];
  confirmed: boolean;
  onSaved: () => void;
}) {
  const captured = new Set(photos.map((p) => p.photo_type));
  const missing = REQUIRED_EXTERIOR_STILLS.filter((r) => !captured.has(r.type));
  const [photoType, setPhotoType] = useState<string>(missing[0]?.type ?? REQUIRED_EXTERIOR_STILLS[0].type);
  const typeToPost = shownPhotoType(missing.map((r) => r.type), photoType);
  const selected = REQUIRED_EXTERIOR_STILLS.find((r) => r.type === typeToPost) ?? REQUIRED_EXTERIOR_STILLS[0];
  const [photo, setPhoto] = useState<string>(selected.photo);
  const [capturedAt, setCapturedAt] = useState("");
  const [confirmedBy, setConfirmedBy] = useState("");
  const [confirmedAt, setConfirmedAt] = useState("");
  useEffect(() => {
    if (photoType !== typeToPost) setPhotoType(typeToPost);
  }, [typeToPost, photoType]);
  useEffect(() => {
    setPhoto(selected.photo);
  }, [selected.photo]);

  return (
    <div className="exterior-form">
      {missing.length > 0 && (
        <form
          className="exterior-form-block"
          data-testid="exterior-add-photo"
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget as HTMLFormElement;
            const field = (name: string) => (form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | null)?.value ?? "";
            const captured = field("captured_at") || capturedAt;
            if (!captured) return;
            const typePosted = shownPhotoType(missing.map((r) => r.type), field("photo_type") || typeToPost);
            const photoPosted = field("photo") || photo;
            const res = await post("/api/job/exterior/photo", {
              photo_type: typePosted,
              photo: photoPosted,
              captured_at: toCentralOffset(captured),
              notes: "Licensed CC BY 2.0 stand-in still (MOCK).",
            });
            if (!res.error) {
              setCapturedAt("");
              onSaved();
            }
          }}
        >
          <p className="materials-note">Add a licensed CC BY 2.0 stand-in still for each required type, with the time and date it was captured, or upload a device photo. Licensed stand-in stills stay clearly labeled. The six types are Front of house / front elevation, House number / address marker, Street view / approach, Main entry door / access point, Driveway / loading access, and Front yard / walkway / access path.</p>
          <label className="exterior-field">
            <span>Photo type</span>
            <select name="photo_type" value={typeToPost} onChange={(e) => setPhotoType(e.target.value)}>
              {missing.map((r) => (
                <option key={r.type} value={r.type}>{r.label}</option>
              ))}
            </select>
          </label>
          <label className="exterior-field">
            <span>Licensed stand-in still</span>
            <select name="photo" value={photo} onChange={(e) => setPhoto(e.target.value)}>
              {REQUIRED_EXTERIOR_STILLS.map((r) => (
                <option key={r.photo} value={r.photo}>{r.label}</option>
              ))}
            </select>
          </label>
          <label className="exterior-field">
            <span>Captured at (time and date)</span>
            <input type="datetime-local" name="captured_at" required value={capturedAt} onChange={(e) => setCapturedAt(e.target.value)} />
          </label>
          <DevicePhotoCapture onFile={(file) => {
            const d = new Date(file.lastModified || Date.now());
            const pad = (n: number) => String(n).padStart(2, "0");
            setCapturedAt(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`);
          }} />
          <button type="submit" className="btn btn-primary" disabled={!capturedAt}>Add exterior photo</button>
        </form>
      )}
      {!confirmed && (
        <form
          className="exterior-form-block"
          data-testid="exterior-confirm-address"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!confirmedBy || !confirmedAt) return;
            const res = await post("/api/job/exterior/confirm-address", {
              confirmed_by: confirmedBy,
              confirmed_at: toCentralOffset(confirmedAt),
              notes: "Address confirmed against the fictional claim record (MOCK). GPS is fictional.",
            });
            if (!res.error) onSaved();
          }}
        >
          <p className="materials-note">Confirm the loss address. Record who confirmed it and when. GPS on this demo path is fictional.</p>
          <label className="exterior-field">
            <span>Confirmed by</span>
            <input type="text" required value={confirmedBy} onChange={(e) => setConfirmedBy(e.target.value)} placeholder="Alex Rivera (MOCK)" />
          </label>
          <label className="exterior-field">
            <span>Confirmed at (time and date)</span>
            <input type="datetime-local" required value={confirmedAt} onChange={(e) => setConfirmedAt(e.target.value)} />
          </label>
          <button type="submit" className="btn btn-primary" disabled={!confirmedBy || !confirmedAt}>Confirm address</button>
        </form>
      )}
    </div>
  );
}


function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("The photo could not be read."));
    reader.onload = () => {
      const result = String(reader.result ?? "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(file);
  });
}

function DevicePhotoCapture({ onFile }: { onFile: (file: File) => void }) {
  const onChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onFile(file);
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) onFile(file);
  };
  return (
    <div className="device-photo-capture">
      <div data-device="phone" className="exterior-field">
        <span>On a phone</span>
        <label className="btn btn-sm">Take photo<input type="file" accept="image/*" capture="environment" onChange={onChange} /></label>
        <label className="btn btn-sm">Choose from library<input type="file" accept="image/*" onChange={onChange} /></label>
      </div>
      <div data-device="ipad" className="exterior-field">
        <span>On an iPad</span>
        <label className="btn btn-sm">Take photo<input type="file" accept="image/*" capture="environment" onChange={onChange} /></label>
        <label className="btn btn-sm">Choose from library<input type="file" accept="image/*" onChange={onChange} /></label>
      </div>
      <div data-device="computer" className="exterior-field">
        <span>On a computer</span>
        <label className="btn btn-sm">Choose photos<input type="file" accept="image/*" multiple onChange={onChange} /></label>
        <div data-testid="photo-drop" className="photo-drop" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>Drop photos here</div>
      </div>
    </div>
  );
}

function RoomPhotoForm({ onSaved }: { onSaved: () => void }) {
  const [room, setRoom] = useState("Living room");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const { data: status } = useData("/api/status");
  const describeOn = status?.photoDescribe === true;
  const [described, setDescribed] = useState<any | null>(null);
  return (
    <form
      className="exterior-form-block"
      data-testid="room-add-photo"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!file) return;
        setBusy(true);
        setDescribed(null);
        try {
          const data_base64 = await fileToBase64(file);
          const res = await post("/api/job/photos", {
            kind: "room",
            room,
            captured_at: new Date().toISOString(),
            content_type: file.type || "image/jpeg",
            filename: file.name,
            data_base64,
          });
          if (!res.error) {
            setFile(null);
            if (res.describe) setDescribed(res.describe);
            onSaved();
          }
        } finally {
          setBusy(false);
        }
      }}
    >
      <p className="materials-note">After the exterior gate is complete, add a room photo. A later inventory run will read these room photos. Licensed stand-in stills remain available for demo and replay.</p>
      <label className="exterior-field">
        <span>Room</span>
        <input value={room} onChange={(e) => setRoom(e.target.value)} required />
      </label>
      <DevicePhotoCapture onFile={setFile} />
      {describeOn && <p className="materials-note" data-testid="describe-note">When you add a photo, Muse Ember describes it and the app looks up a store match from that description. Open Review to see the new line.</p>}
      <button type="submit" className="btn btn-primary" disabled={!file || busy}>{busy && describeOn ? "Describing the photo…" : "Add room photo"}</button>
      {described && (
        <div className="product-match" data-testid="describe-result">
          {described.status === "described" && described.line ? (
            <>
              <p><strong>Described by Muse Ember:</strong> {described.line.description}</p>
              <p className="muted">Item type: {described.line.category ?? "unknown"}{described.line.brand ? ` · Brand: ${described.line.brand}` : ""}</p>
              {described.line.product_match?.search_phrase ? <p className="muted">Store search: {described.line.product_match.search_phrase}</p> : null}
              {described.line.product_match?.link_url && described.line.product_match.link_kind === "product_page" ? (
                <p>Store match: <a href={described.line.product_match.link_url} target="_blank" rel="noreferrer">{described.line.product_match.product_name || "Open product page"}</a>{described.line.product_match.store ? ` at ${described.line.product_match.store}` : ""}{described.line.product_match.price ? ` · ${described.line.product_match.price}` : ""}</p>
              ) : (
                <p className="muted">No store page found yet. Open Review to look again or add a link.</p>
              )}
            </>
          ) : (
            <p className="muted">{described.message}</p>
          )}
        </div>
      )}
    </form>
  );
}
