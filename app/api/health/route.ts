import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { isAuthorizedRequest, LOCKED_COOKIE_NAME, readAuthTokenFromCookies } from '@/lib/auth';
import { getStorageHealthInfo } from '@/lib/sheets';

export const dynamic = 'force-dynamic';

export async function GET() {
  const cookieStore = cookies();
  const isAuthed = await isAuthorizedRequest(
    readAuthTokenFromCookies(cookieStore),
    cookieStore.get(LOCKED_COOKIE_NAME)?.value
  );

  if (!isAuthed) {
    return NextResponse.json(
      {
        status: 'ok',
        timestamp: new Date().toISOString(),
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const health = getStorageHealthInfo();
  return NextResponse.json(
    {
      status: 'ok',
      timestamp: new Date().toISOString(),
      persistenceMode: health.storageMode,
      localWritable: health.localWritable,
      ephemeralFallback: health.ephemeralFallback,
      cloudConfigured: health.cloudConfigured,
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
