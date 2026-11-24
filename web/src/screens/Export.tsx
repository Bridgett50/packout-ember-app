export default function Export() {
  return (
    <section>
      <h2>Export</h2>
      <p className="muted">Exports include only lines a person approved. The spreadsheet adapter (Ember writes a mapping, code validates it) arrives at Gate 2.</p>
      <a className="button" href="/api/export.csv" download="packout-ember-export.csv">Download CSV of approved lines</a>
    </section>
  );
}
