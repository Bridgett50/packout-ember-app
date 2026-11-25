export default function Export() {
  return (
    <section>
      <h2>Export</h2>
      <p className="muted">The CSV holds only lines a person approved on Review. A box ID appears only for boxes a person approved on Pack. Data is MOCK. The spreadsheet adapter is not built yet (Gate 2).</p>
      <a className="button" href="/api/export.csv" download="packout-ember-export.csv">Download CSV of approved lines</a>
    </section>
  );
}
