import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { isAuthorizedRequest } from '@/lib/auth';
import { getAllSheetRows } from '@/lib/sheets';
import { sanitizeCsvCell } from '@/lib/utils';

export const dynamic = 'force-dynamic';

export async function GET() {
  const cookieStore = cookies();
  const isAuthed = await isAuthorizedRequest(
    cookieStore.get('kaisifos_auth')?.value,
    cookieStore.get('kaisifos_locked')?.value
  );
  if (!isAuthed) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { rows } = await getAllSheetRows();
    const csvLines = rows.map((row) =>
      row.map((cell) => sanitizeCsvCell(String(cell ?? ''))).join(',')
    );
    const csvBody = csvLines.join('\r\n');

    return new NextResponse(csvBody, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="kaisifos-jobs.csv"',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    console.error('[CSV Export] Error:', err);
    return NextResponse.json({ error: 'Failed to export CSV' }, { status: 500 });
  }
}
