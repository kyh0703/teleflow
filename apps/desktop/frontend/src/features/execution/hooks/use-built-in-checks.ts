import { useEffect, useState } from 'react';
import { ListBuiltInChecks } from '../../../../bindings/teleflow/apps/desktop/app';

export function useBuiltInChecks(enabled = true) {
  const [checks, setChecks] = useState<ReadonlyMap<string, string> | null>();

  useEffect(() => {
    if (!enabled || checks !== undefined) return;
    let active = true;
    void ListBuiltInChecks().then((entries) => {
      if (!active) return;
      const catalog = new Map<string, string>();
      for (const { scenarioId, expectations } of entries) {
        catalog.set(scenarioId, expectations.join('\n'));
      }
      setChecks(catalog);
    }, () => {
      if (active) setChecks(null);
    });
    return () => { active = false; };
  }, [checks, enabled]);

  return checks;
}
