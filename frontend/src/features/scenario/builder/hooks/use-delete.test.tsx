import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useDelete } from './use-delete';

const removeNode = vi.fn();
const removeEdge = vi.fn();
const removeSelectedElements = vi.fn();
const setSelectedNode = vi.fn();
const isSelected = vi.fn();

vi.mock('../store/flow-editor-context', () => ({
  useFlowEditorActions: () => ({
    removeNode,
    removeEdge,
    removeSelectedElements,
    setSelectedNode,
  }),
}));

vi.mock('./use-select', () => ({
  useSelect: () => ({
    isSelected,
  }),
}));

describe('useDelete', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isSelected.mockReturnValue(false);
  });

  it('does not delete selected elements when nothing is selected', () => {
    const { result } = renderHook(() => useDelete());

    result.current.deleteSelected();

    expect(removeSelectedElements).not.toHaveBeenCalled();
    expect(setSelectedNode).not.toHaveBeenCalled();
  });

  it('clears selection and deletes selected elements when selection exists', () => {
    isSelected.mockReturnValue(true);

    const { result } = renderHook(() => useDelete());

    result.current.deleteSelected();

    expect(setSelectedNode).toHaveBeenCalledWith(null);
    expect(removeSelectedElements).toHaveBeenCalledTimes(1);
  });

  it('deletes a specific node directly', () => {
    const { result } = renderHook(() => useDelete());

    result.current.deleteNode('node-1');

    expect(removeNode).toHaveBeenCalledWith('node-1');
    expect(removeSelectedElements).not.toHaveBeenCalled();
  });

  it('deletes a specific edge directly', () => {
    const { result } = renderHook(() => useDelete());

    result.current.deleteEdge('edge-1');

    expect(removeEdge).toHaveBeenCalledWith('edge-1');
    expect(removeSelectedElements).not.toHaveBeenCalled();
  });
});
