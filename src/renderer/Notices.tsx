import type { LibraryState } from '../shared/library.ts';
import type { LibraryChoice } from '../shared/messages.ts';

export function Notices({ lib, libraries, onReload }: { lib: LibraryState | null; libraries: LibraryChoice[]; onReload: () => void }) {
  const configured = libraries.find((l) => l.configured);
  const current = libraries.find((l) => l.current);
  return (
    <div id="notices" role="status">
      {configured && current && !configured.current && (
        <div>
          {configured.available
            ? `Rekordbox uses the library in ${configured.dir}. You are looking at a different one.`
            : `Rekordbox uses the library in ${configured.dir}, which isn't connected. This is the copy in ${current.dir}, so it may be out of date.`}
        </div>
      )}
      {lib?.libraryChanged && (
        <div>This library has changed on disk since it was loaded.<button className="line" onClick={onReload}>Reload</button></div>
      )}
      {!!lib?.filesLeft && (
        <div>
          {`${lib.filesLeft === 1 ? 'The file of 1 removed track' : `The files of ${lib.filesLeft.toLocaleString()} removed tracks`} couldn't be moved to the _Removed folder. Another program may have it open.`}
          <button className="line" onClick={onReload}>Try again</button>
        </div>
      )}
    </div>
  );
}
