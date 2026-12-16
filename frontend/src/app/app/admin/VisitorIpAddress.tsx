const matchLabel = 'This visitor shares your IP address';

export default function VisitorIpAddress({ address, matchesViewerIp }: { address?: string; matchesViewerIp?: boolean }) {
  const warning = matchesViewerIp && <span role="img" aria-label={matchLabel} title={matchLabel}>⚠️</span>;
  if (!address) return warning || null;
  return (
    <span>
      {address}
      {warning && <> {warning}</>}
    </span>
  );
}
