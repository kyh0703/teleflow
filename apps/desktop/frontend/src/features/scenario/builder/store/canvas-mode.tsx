import { createContext, useContext } from 'react';
import type { XYPosition } from '@xyflow/react';

export type NodeAction = 'duplicate' | 'pin' | 'disable' | 'note';
export interface CanvasMode {
  readOnly: boolean;
  zoom: number;
  onInsert: (edgeId: string, point: XYPosition) => void;
  onNodeAction: (id: string, action: NodeAction) => void;
}

const Mode = createContext<CanvasMode | null>(null);
export const CanvasModeProvider = Mode.Provider;
const standalone: CanvasMode = { readOnly: false, zoom: 1, onInsert: () => {}, onNodeAction: () => {} };
export function useCanvasMode() {
  return useContext(Mode) ?? standalone;
}
