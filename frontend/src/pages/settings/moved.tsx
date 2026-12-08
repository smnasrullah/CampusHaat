import { Navigate, useLocation } from 'react-router-dom';

/** An address that moved into Settings: forward, keeping the query (?add=…) and the hash. Tiny: App.tsx imports it. */
export function SettingsMoved({ to }: { to: string }) {
  const { search, hash } = useLocation();
  return <Navigate to={to + search + hash} replace />;
}
