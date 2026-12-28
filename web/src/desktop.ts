// What the desktop app offers the page. In a browser there is none of it. See desktop/preload.cjs.
export type NativeItem = { id: string; text: string; key?: string; disabled?: boolean; checked?: boolean } | { text: string; items: NativeItem[] } | '-';
export type Desktop = {
  /** The first circuit is on the screen, so the splash screen can go. */
  ready(): void;
  /** Asks where to save. Gives the path, or null if the user cancelled. */
  save(name: string, bytes: Uint8Array): Promise<string | null>;
  /** Writes or reads a file that the user opened or saved before. */
  write(path: string, text: string): Promise<void>;
  read(path: string): Promise<string>;
  /** Opens such a file again, as a double click would. Gives false if it cannot be read. */
  open(path: string): Promise<boolean>;
  /** Empties the system's own list of recent files. */
  clearRecent(): void;
  /** Where a file that the user chose or dropped is, or ''. */
  pathOf(file: File): string;
  title(name: string, edited: boolean, path: string | null): void;
  menus(menus: { text: string; items: NativeItem[] }[]): void;
  onMenu(run: (id: string) => void): void;
  onOpen(open: (path: string, name: string, text: string) => void): void;
};
declare global { interface Window { acsDesktop?: Desktop } }

export const desktop = typeof window === 'undefined' ? undefined : window.acsDesktop;
/** Where kept circuits are. */
export const HERE = desktop ? 'on this computer' : 'in this browser';
export const baseName = (path: string) => path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
