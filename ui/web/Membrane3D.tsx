import { useEffect, useMemo, useRef, useState } from "react";
import page from "../src/app/page.module.css";
import type { VisualProps } from "../src/app/platform";
import css from "./Membrane3D.module.css";
import { fmt, readUnit, STREAM_NAMES, type StreamId } from "./model";
import { data } from "./platform";
import { LABEL_BELOW, MembraneScene, SALT_MAX, SALT_STOPS, type LabelId } from "./scene";

const LABELS: LabelId[] = ["membrane", "shell", "brine", "permeate", "bore"];

/** Inputs of a test from the middle of the OsARO tests that have bore flow. */
function example(): [Record<string, string>, Record<string, string>] {
  const at = (k: string) => data.columns.indexOf(k);
  const rows = data.rows.filter(([, c]) =>
    c[at("Membrane Mode (RO or OsARO)")] === "OsARO" && Number(c[at("Bore In Q (GPM), TDS Calculation")]) > 0);
  const cells = (rows[Math.floor(rows.length / 2)] ?? data.rows[0])[1];
  const pick = (keys: string[]) => Object.fromEntries(keys.map(k => [k, String(cells[at(k)] ?? "")]));
  return [pick(["Shell Feed", "Configuration", "Membrane Mode (RO or OsARO)"]), pick(["Brine Pressure (psi)"])];
}

export default function Membrane3D({ matches, shown, onShow, onExample }: VisualProps) {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<MembraneScene | null>(null);
  const labels = useRef<Partial<Record<LabelId, HTMLDivElement | null>>>({});
  const [no3d, setNo3d] = useState(false);
  const unit = useMemo(() => (shown ? readUnit(shown) : null), [shown]);

  useEffect(() => {
    if (!host.current) return;
    try {
      scene.current = new MembraneScene(host.current, place => {
        const width = host.current?.clientWidth ?? 0, height = host.current?.clientHeight ?? 0;
        for (const id of LABELS) {
          const el = labels.current[id];
          if (!el) continue;
          const { x, y } = place(id), w = el.offsetWidth;
          const left = Math.min(Math.max(x - w / 2, 6), width - w - 6);
          const h = el.offsetHeight, top = LABEL_BELOW.has(id) ? Math.min(y, height - h - 50) : Math.max(4, y - h);
          el.style.transform = `translate(${left.toFixed(1)}px, ${top.toFixed(1)}px)`;
          el.style.visibility = "visible";
        }
      });
    } catch {
      // Only known once the browser has been asked for a 3D canvas.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setNo3d(true);
    }
    return () => { scene.current?.dispose(); scene.current = null; };
  }, []);
  useEffect(() => { scene.current?.update(unit); }, [unit]);

  const label = (id: LabelId) => {
    if (id === "membrane")
      return <><b>Through the membrane</b>{unit && <span>{unit.crossing === null ? "not recorded" : `${fmt(unit.crossing)} GPM`}</span>}</>;
    const s = unit?.streams[id as StreamId];
    return (
      <>
        <b>{STREAM_NAMES[id]}</b>
        {s && (s.flow === 0 ? <span>no flow</span> : (
          <>
            <span>{s.flow === null ? "flow not recorded" : `${fmt(s.flow)} GPM`}</span>
            <span>{s.tds === null ? "salt not recorded" : `${fmt(s.tds)} ppt`}</span>
            {s.psi !== null && <span>{fmt(s.psi)} psi</span>}
          </>
        ))}
      </>
    );
  };

  return (
    <section className={page.card} aria-label="Live 3D view">
      <div className={page.cardHeader}>
        <h2 className={page.cardTitle}>Live 3D view</h2>
        <button className={`${page.btn} ${page.btnGhost}`} onClick={() => onExample(...example())}>Try an example</button>
      </div>
      {matches.length > 0 && (
        <div className={css.rows} role="group" aria-label="Test shown in 3D">
          <span>Excel row</span>
          {matches.map(m => (
            <button key={m.matched_row} aria-pressed={m === shown} onClick={() => onShow(m.matched_row)}>{m.matched_row}</button>
          ))}
        </div>
      )}
      <div className={css.stage}>
        <div ref={host} className={css.canvas} />
        {no3d && <p className={css.message}>This browser cannot show 3D graphics. The lookup still works.</p>}
        {!no3d && LABELS.map(id => (
          <div key={id} ref={el => { labels.current[id] = el; }} className={css.label}>{label(id)}</div>
        ))}
        {!no3d && !unit && <p className={css.message}>Choose any input to see the closest test here.</p>}
        <div className={css.scale}>
          Salt 0 <i style={{ background: `linear-gradient(to right, ${SALT_STOPS.join(",")})` }} /> {SALT_MAX} ppt
        </div>
        <div className={css.zoom}>
          <button onClick={() => scene.current?.zoom(0.8)} aria-label="Zoom in">+</button>
          <button onClick={() => scene.current?.zoom(1.25)} aria-label="Zoom out">−</button>
          <button onClick={() => scene.current?.resetView()} aria-label="Reset view">⟲</button>
        </div>
      </div>
      {unit?.warning && <p className={css.warning} role="status">{unit.warning}</p>}
      {unit && (
        <dl className={css.stats}>
          {unit.stats.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl>
      )}
      <p className={css.note}>
        Thicker pipe means more flow. Drag to turn. Values come from the selected spreadsheet row; the pipe layout is illustrative.
      </p>
    </section>
  );
}
