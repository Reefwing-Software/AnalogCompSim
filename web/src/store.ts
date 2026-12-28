// Circuits kept in this browser. Nothing here leaves the computer.
import { type Project, parseProject, serialise } from './project';

const KEY = 'analogcompsim.library', CURRENT = 'analogcompsim.current', FILE = 'analogcompsim.file';
export type Kept = { id: string; name: string; saved: number; text: string };

export function keptCircuits(): Kept[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? (list as Kept[]).filter((k) => typeof k?.id === 'string' && typeof k.text === 'string' && typeof k.name === 'string').sort((a, b) => b.saved - a.saved) : [];
  } catch { return []; }
}
/** Keeps a circuit under an id, or a new one. Throws if the browser has no room or no storage. */
export function keep(project: Project, id: string | null): string {
  const key = id ?? crypto.randomUUID(), entry: Kept = { id: key, name: project.name, saved: Date.now(), text: serialise(project) };
  localStorage.setItem(KEY, JSON.stringify([entry, ...keptCircuits().filter((k) => k.id !== key)]));
  return key;
}
export function forget(id: string) {
  try { localStorage.setItem(KEY, JSON.stringify(keptCircuits().filter((k) => k.id !== id))); } catch { /* it stays in the list */ }
}
export const openKept = (k: Kept) => parseProject(k.text);

/** Which kept circuit was open when the page closed. */
export const currentId = () => { try { return localStorage.getItem(CURRENT); } catch { return null; } };
export function setCurrentId(id: string | null) { try { if (id) localStorage.setItem(CURRENT, id); else localStorage.removeItem(CURRENT); } catch { /* it opens as a new circuit next time */ } }

/** The file that was open when the desktop app closed. */
export const currentFile = () => { try { return localStorage.getItem(FILE); } catch { return null; } };
export function setCurrentFile(path: string | null) { try { if (path) localStorage.setItem(FILE, path); else localStorage.removeItem(FILE); } catch { /* it opens as a new circuit next time */ } }

/** A preference of this browser, such as which panels are open. */
export function preference<T extends object>(name: string, usual: T): T {
  try { return { ...usual, ...JSON.parse(localStorage.getItem(`analogcompsim.${name}`) ?? '{}') }; } catch { return usual; }
}
export function setPreference(name: string, value: object) { try { localStorage.setItem(`analogcompsim.${name}`, JSON.stringify(value)); } catch { /* it is not remembered */ } }
