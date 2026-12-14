import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../ui/button';
import { PROOF_ACCEPT, proofFileError, mb } from '../../lib/proof';
import { cn } from '../../lib/utils';

interface Props {
  id: string;
  files: File[];
  onChange: (files: File[]) => void;
  disabled?: boolean;
}

// Drag-and-drop or click to pick proof files. Refused files are reported and not added.
export function FileDropzone({ id, files, onChange, disabled }: Props) {
  const [over, setOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  function add(list: FileList | File[]) {
    const accepted: File[] = [];
    for (const file of Array.from(list)) {
      const error = proofFileError(file);
      if (error) toast.error(error);
      else accepted.push(file);
    }
    if (accepted.length) onChange([...files, ...accepted]);
  }

  return (
    <div className="space-y-2">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (!disabled) add(e.dataTransfer.files);
        }}
        className={cn(
          'border border-dashed p-5 text-center transition-colors',
          over ? 'border-accent-600 bg-accent-50' : 'border-line',
          disabled && 'opacity-60'
        )}
      >
        <p className="text-sm">
          Drag files here, or{' '}
          <button
            type="button"
            disabled={disabled}
            onClick={() => inputRef.current?.click()}
            className="font-medium text-accent-600 underline-offset-4 hover:underline"
          >
            choose files
          </button>
        </p>
        <p className="mt-1 text-xs text-muted-foreground">PDF, JPG or PNG · up to 3 MB each</p>
        <input
          ref={inputRef}
          id={id}
          type="file"
          accept={PROOF_ACCEPT}
          multiple
          disabled={disabled}
          className="sr-only"
          onChange={(e) => {
            add(e.target.files || []);
            e.target.value = '';
          }}
        />
      </div>

      {files.length > 0 && (
        <ul className="divide-y divide-line border border-line">
          {files.map((file, i) => (
            <li key={`${file.name}-${i}`} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
              <span className="min-w-0 truncate">
                {file.name} <span className="text-muted-foreground">({mb(file.size)} MB)</span>
              </span>
              <Button
                variant="ghost"
                size="sm"
                disabled={disabled}
                onClick={() => onChange(files.filter((_, j) => j !== i))}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      {files.length > 1 && (
        <p className="text-xs text-muted-foreground">
          These {files.length} files will be merged into one PDF before upload.
        </p>
      )}
    </div>
  );
}
