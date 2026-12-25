"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** How a stored key is shown (see electron/settingsSecrets.js): the real one never reaches this page. */
const MASK = "•";

interface Options<T> {
  /** Stores the fields that changed. */
  save: (patch: Partial<T>) => unknown;
  /** Fields holding a key, shown as a row of dots once stored. */
  secrets?: readonly (keyof T)[];
}

/**
 * Text fields that keep what was typed: call `autoSave` when the focus leaves
 * them; closing the page saves too. Only changed fields are sent. A key that
 * was emptied is removed by `saveAll` (the Save button) only, because it can't
 * be read back, and what is left of the dots is never taken for a key.
 */
export function useSavedFields<T extends Record<string, string>>(initial: T, options: Options<T>) {
  const [fields, setFields] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const now = useRef(initial);
  const stored = useRef(initial);
  const opts = useRef(options);
  opts.current = options;

  const update = useCallback((next: T, nextStored = stored.current) => {
    now.current = next;
    stored.current = nextStored;
    setFields(next);
    setSaved(nextStored);
  }, []);

  /** Fills the fields from the stored values, leaving alone one being edited. */
  const load = useCallback((values: Partial<T>) => {
    const next = { ...now.current };
    for (const key of Object.keys(values) as (keyof T)[]) if (now.current[key] === stored.current[key]) next[key] = values[key]!;
    update(next, { ...stored.current, ...values });
  }, [update]);

  const set = useCallback(<K extends keyof T>(key: K, value: T[K]) => update({ ...now.current, [key]: value }), [update]);

  const save = useCallback(async (all: boolean): Promise<boolean> => {
    const sent = now.current;
    const patch: Partial<T> = {};
    for (const key of Object.keys(sent) as (keyof T)[]) {
      if (sent[key] === stored.current[key]) continue;
      let value: string = sent[key];
      if (opts.current.secrets?.includes(key)) {
        value = value.replaceAll(MASK, "").trim();
        if (!value && (sent[key].includes(MASK) || !all)) continue;
      }
      patch[key] = value as T[keyof T];
    }
    const keys = Object.keys(patch) as (keyof T)[];
    if (keys.length === 0) return false;
    await opts.current.save(patch);
    const nextStored = { ...stored.current };
    for (const key of keys) nextStored[key] = sent[key];
    update(now.current, nextStored);
    return true;
  }, [update]);

  const autoSave = useCallback(() => save(false), [save]);
  const saveAll = useCallback(() => save(true), [save]);
  useEffect(() => () => void autoSave(), [autoSave]);

  return { fields, saved, set, load, autoSave, saveAll };
}
