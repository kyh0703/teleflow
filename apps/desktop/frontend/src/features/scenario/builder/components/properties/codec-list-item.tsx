import { useState } from 'react';
import { GripVertical } from 'lucide-react';
import { useI18n } from '@/lib/i18n/provider';
import { DEFAULT_CODECS } from '../../types/scenario';
import { cn } from '@/lib/utils';

interface CodecListItemProps {
  codec: string;
  index: number;
  onMove: (fromIndex: number, toIndex: number) => void;
}

// Codec payload types mapping (RTP payload type numbers)
const CODEC_PAYLOAD_TYPES: Record<string, number> = {
  PCMU: 0,
  PCMA: 8,
};

export function CodecPriority({ codecs, onChange }: { codecs?: string[]; onChange: (codecs: string[]) => void }) {
  const { messages } = useI18n();
  const order = codecs?.length ? codecs : DEFAULT_CODECS;

  function moveCodec(fromIndex: number, toIndex: number) {
    if (fromIndex < 0 || fromIndex >= order.length) return;
    const next = [...order];
    const [codec] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, codec);
    onChange(next);
  }

  return (
    <section className="space-y-3">
      <h4 className="text-base font-semibold text-foreground">{messages.sipInstanceProperties.codecsTitle}</h4>
      <div className="space-y-2">
        {order.map((codec, index) => (
          <CodecListItem key={codec} codec={codec} index={index} onMove={moveCodec} />
        ))}
      </div>
    </section>
  );
}

function CodecListItem({ codec, index, onMove }: CodecListItemProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);

  const handleDragStart = (e: React.DragEvent) => {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', index.toString());
    setIsDragging(true);
  };

  const handleDragEnd = () => {
    setIsDragging(false);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  };

  const handleDragEnter = () => {
    setIsDragOver(true);
  };

  const handleDragLeave = () => {
    setIsDragOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);

    const fromIndex = parseInt(e.dataTransfer.getData('text/plain'), 10);
    if (!isNaN(fromIndex) && fromIndex !== index) {
      onMove(fromIndex, index);
    }
  };

  const payloadType = CODEC_PAYLOAD_TYPES[codec] ?? '?';

  return (
    <div
      draggable
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragOver={handleDragOver}
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={cn(
        'nodrag flex cursor-grab items-center gap-2 border-b px-1 py-1.5 text-sm last:border-b-0 active:cursor-grabbing',
        isDragging && 'opacity-50',
        isDragOver ? 'bg-accent outline-1 outline-ring' : 'hover:bg-muted'
      )}
    >
      <GripVertical aria-hidden="true" className="size-4 text-muted-foreground" />
      <span className="flex-1 font-medium">{codec}</span>
      <span className="text-xs tabular-nums text-muted-foreground">({payloadType})</span>
    </div>
  );
}
