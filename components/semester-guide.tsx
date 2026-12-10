"use client";
import { useRef, useState } from "react";
import { BookOpen, CaretDown, X } from "@phosphor-icons/react";
import courses from "@/lib/curriculum.json";

export function SemesterGuide({ onDraft, compact = false }: { onDraft: (prompt: string) => void; compact?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [program, setProgram] = useState("BSCS");
  const [year, setYear] = useState(1);
  const [semester, setSemester] = useState(1);
  const rows = courses.filter(course => course.program === program && course.year === year && course.semester === semester);
  return <>
    <button type="button" className={compact ? "guide-trigger compact" : "guide-trigger"} onClick={() => dialog.current?.showModal()}>
      <BookOpen size={17} /> Semester guide
    </button>
    <dialog ref={dialog} className="semester-guide" aria-label="Semester guide">
      <header><div><h2>Semester guide</h2><p>SNSU prospectus · AY 2026–2027</p></div>
        <button aria-label="Close semester guide" onClick={() => dialog.current?.close()}><X size={19} /></button>
      </header>
      <div className="guide-filters">
        <label>Program<select value={program} onChange={e => setProgram(e.target.value)}>{["BSCS","BSIS","BSIT"].map(p => <option key={p}>{p}</option>)}</select></label>
        <label>Year<select value={year} onChange={e => setYear(Number(e.target.value))}>{[1,2,3,4].map(y => <option key={y} value={y}>Year {y}</option>)}</select></label>
        <label>Semester<select value={semester} onChange={e => setSemester(Number(e.target.value))}><option value={1}>First</option><option value={2}>Second</option></select></label>
      </div>
      <p className="guide-count" aria-live="polite">{rows.length} subjects · {rows.reduce((n, r) => n + r.units, 0)} units</p>
      <div className="guide-list" key={program+year+semester}>
        {rows.map(r => {
          const prerequisites = [...new Set(r.prerequisites)].join(", ") || (r.note?.startsWith("The entry says") ? "Requirements unspecified" : "None listed");
          return <details key={r.code}><summary><span><small>{r.code}</small><strong>{r.title}</strong></span><span>{r.units}u</span><CaretDown size={15} /></summary>
            <div className="guide-detail"><p>Prerequisites: {prerequisites}</p>
              {r.corequisites.length > 0 && <p>Co-requisites: {r.corequisites.join(", ")}</p>}
              {r.note && <p>{r.note}</p>}
              <small>{program} prospectus · page {r.page}</small>
              <button onClick={() => {
                dialog.current?.close();
                onDraft(`Help me prepare for ${r.code} (${r.title}). I’m looking at ${program}, year ${year}, semester ${semester}. The AY 2026–2027 prospectus, page ${r.page}, lists ${r.units} units. Prerequisites: ${prerequisites}. Co-requisites: ${r.corequisites.join(", ") || "None listed"}.${r.note ? " " + r.note : ""} Suggest one practice exercise.`);
              }}>Add to my message ↗</button>
            </div></details>;
        })}
      </div>
    </dialog>
  </>;
}
