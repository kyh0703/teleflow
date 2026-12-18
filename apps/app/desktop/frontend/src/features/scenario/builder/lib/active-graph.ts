type Step = { id: string; type?: string; data: Record<string, unknown> };
type Link = { source: string; target: string; sourceHandle?: string | null; data?: { branchType?: unknown } | null };

export function activeGraph<N extends Step, E extends Link>(
  nodes: N[],
  edges: E[],
): { nodes: N[]; edges: E[]; invalid?: string } {
  if (!nodes.some((n) => n.data?.disabled === true)) return { nodes, edges };
  const skipped = new Map<string, string>();
  for (const node of nodes) {
    if (node.data?.disabled !== true) continue;
    if (node.type !== 'command' && node.type !== 'event') return { nodes, edges, invalid: node.id };
    skipped.set(node.id, '');
  }
  for (const edge of edges) {
    if (!skipped.has(edge.source)) continue;
    if (skipped.get(edge.source) || edge.sourceHandle === 'failure' || edge.data?.branchType === 'failure')
      return { nodes, edges, invalid: edge.source };
    skipped.set(edge.source, edge.target);
  }
  const resolved = new Map<string, string>();
  for (const id of skipped.keys()) {
    const path: string[] = [];
    let next = id;
    while (skipped.has(next) && !resolved.has(next)) {
      if (path.length >= skipped.size) return { nodes, edges, invalid: id };
      path.push(next);
      next = skipped.get(next)!;
    }
    for (const step of path) resolved.set(step, resolved.get(next) ?? next);
  }
  const links: E[] = [];
  for (const edge of edges) {
    if (skipped.has(edge.source)) continue;
    const target = resolved.get(edge.target);
    if (target !== '') links.push(target === undefined ? edge : { ...edge, target });
  }
  return { nodes: nodes.filter((node) => !skipped.has(node.id)), edges: links };
}
