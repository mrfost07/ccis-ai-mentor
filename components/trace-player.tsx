"use client";
import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import type { Trace } from "@/lib/algorithm-trace";

export function TracePlayer({ trace }: { trace: Trace }) {
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const reduced = useReducedMotion();
  const last = trace.frames.length - 1;
  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => {
      setStep(step + 1);
      if (step + 1 >= last) setPlaying(false);
    }, 1100);
    return () => clearTimeout(timer);
  }, [playing, step, last]);
  const frame = trace.frames[step];
  const counts = new Map<string, number>();
  const seek = (index: number) => { setPlaying(false); setStep(index); };
  return <figure className="trace-player">
    <figcaption>{trace.title}</figcaption>
    <div className="trace-stage"><ol aria-label="Algorithm state">{frame.values.map((value, i) => {
      const count = counts.get(value) || 0;
      counts.set(value, count + 1);
      return <motion.li key={JSON.stringify([value, count])} layout={!reduced} transition={{ duration: reduced ? 0 : 0.35 }} data-active={frame.active.includes(i)}>
        <small>{i}</small><strong>{value}</strong>{frame.active.includes(i) && <span className="sr-only">Active</span>}
      </motion.li>;
    })}</ol></div>
    <p aria-live="polite">{frame.caption}</p>
    <div className="trace-controls"><button disabled={step === 0} onClick={() => seek(step - 1)}>Previous</button>
      <button onClick={() => { if (step === last) setStep(0); setPlaying(!playing); }}>{playing ? "Pause" : step === last ? "Replay" : "Play"}</button>
      <button disabled={step === last} onClick={() => seek(step + 1)}>Next</button>
      <output>{step + 1} / {last + 1}</output></div>
  </figure>;
}
