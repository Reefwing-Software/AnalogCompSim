import { type Board, partsList } from './board';
import { CHECKED, type Part } from './parts';

export const lcscLink = (part: Part) => <a href={`https://www.lcsc.com/product-detail/${part.lcsc}.html`} target="_blank" rel="noreferrer">{part.lcsc}</a>;
export const checkedOn = () => new Date(`${CHECKED}T00:00`).toLocaleDateString(undefined, { dateStyle: 'long' });

/** Every part that a board needs, with one row for each different one. */
export function PartsTable({ board }: { board: Pick<Board, 'parts'> }) {
  return (
    <>
      <div className="table" tabIndex={0} role="region" aria-label="Parts list">
        <table>
          <thead><tr><th scope="col">Parts</th><th scope="col">Value</th><th scope="col">Part number</th><th scope="col">LCSC stock</th></tr></thead>
          <tbody>
            {partsList(board).map(({ refs, part }) => (
              <tr key={part.lcsc}>
                <th scope="row">{refs.join(', ')}</th><td>{part.value}</td>
                <td>{lcscLink(part)} {part.mpn}</td>
                <td>{part.stock.toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>Stock was checked on {checkedOn()}. Check it again when you order.</p>
    </>
  );
}
