const matchLabel = 'This visitor shares your IP address';

export default function VisitorIpAddress({ address, matchesViewerIp }: { address: string; matchesViewerIp?: boolean }) {
  return (
    <span>
      {address}
      {matchesViewerIp && <> <span role="img" aria-label={matchLabel} title={matchLabel}>⚠️</span></>}
    </span>
  );
}
