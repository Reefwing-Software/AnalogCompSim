// The one folder that the server reads and writes. An assistant chooses the paths, so each is checked.
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export class Folder {
  readonly root: string;
  constructor(root: string) { this.root = realpathSync(resolve(root)); }

  /** The real place of a file, which must be in the folder and, if it exists, must not be a link that leads out of it. */
  async #place(path: string, ending: RegExp, kind: string): Promise<string> {
    if (!ending.test(path)) throw new Error(`${path} must be ${kind}.`);
    const wanted = resolve(this.root, path);
    // A folder that does not exist fails here, so nothing makes folders.
    const parent = await realpath(dirname(wanted)).catch(() => { throw new Error(`There is no folder for ${path}.`); });
    const file = await realpath(join(parent, basename(wanted))).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return join(parent, basename(wanted));
      throw error;
    });
    const inside = relative(this.root, file);
    if (inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) throw new Error(`${path} is outside the folder that this server may use, ${this.root}.`);
    return file;
  }

  async read(path: string): Promise<string> {
    const file = await this.#place(path, /\.(acsim|json)$/i, 'an .acsim or .json file');
    return readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => { throw new Error(error.code === 'ENOENT' ? `There is no file ${path}.` : `${path} could not be read (${error.code}).`); });
  }

  /** Writes a whole file or nothing, so that a circuit is never left half written. Returns its full path. */
  async write(path: string, text: string, ending: RegExp, kind: string, overwrite: boolean): Promise<string> {
    const file = await this.#place(path, ending, kind);
    if (!overwrite) {
      await writeFile(file, text, { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => { throw error.code === 'EEXIST' ? new Error(`${path} exists already. Choose another name, or set overwrite if the user wants it replaced.`) : error; });
      return file;
    }
    const draft = join(dirname(file), `.${basename(file)}.${randomUUID()}.tmp`);
    try {
      await writeFile(draft, text, { flag: 'wx' });
      await rename(draft, file);
    } catch (error) {
      await rm(draft, { force: true });
      throw error;
    }
    return file;
  }

  /** Circuits in the folder itself, not in folders inside it. */
  async circuits(): Promise<string[]> {
    return (await readdir(this.root, { withFileTypes: true })).filter((e) => e.isFile() && /\.acsim$/i.test(e.name)).map((e) => e.name).sort();
  }
}
