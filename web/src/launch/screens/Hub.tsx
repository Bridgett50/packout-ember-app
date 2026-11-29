// The App Map checklist: all 41 numbered screens and where each one is in the app.
import { Card, Honest, Page } from "../kit.tsx";
import { mapCoverage } from "../registry.tsx";

export function HubScreen({ go }: { go: (key: string) => void }) {
  const rows = mapCoverage();
  return (
    <Page id="Map" title="All 41 App Map screens" desc="Every numbered screen from the PackOut App Map and where it lives. The seven hackathon screens stay exactly as submitted; the rest are under Full product." gate="Full product">
      <Honest works={`${rows.filter((r) => r.target).length} of 41 map screens are reachable.`} notYet="Each screen's own 'Not connected yet' note says what still needs an outside service." />
      <Card title="Screens">
        <ol className="launch-map">
          {rows.map((r) => (
            <li key={r.id}>
              <span className="launch-map-id">{r.id}</span>
              <span className="launch-map-name">{r.name}</span>
              <span className="small muted">{r.where}</span>
              {r.target && <button type="button" className="btn btn-sm" onClick={() => go(r.target)}>Open</button>}
            </li>
          ))}
        </ol>
      </Card>
    </Page>
  );
}
