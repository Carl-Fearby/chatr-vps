'use client';

import { useEffect } from 'react';
import { getApiBase } from '@/lib/api';

/**
 * Keep the public documentation link useful. The interactive docs are owned
 * by the Express API, so the Next.js app forwards this route instead of
 * rendering its default 404 page.
 */
export default function DocsRedirectPage() {
  useEffect(() => {
    window.location.replace(`${getApiBase()}/api/docs`);
  }, []);

  return (
    <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: '2rem' }}>
      <p>Opening Chatr API documentation…</p>
    </main>
  );
}
