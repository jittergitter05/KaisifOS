import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import {
  isAuthorizedRequest,
  LOCKED_COOKIE_NAME,
  readAuthTokenFromCookies,
} from '@/lib/auth';
import { getAllSheetRows } from '@/lib/sheets';
import { sanitizeCsvCell } from '@/lib/utils';

export const dynamic = 'force-dynamic';

export async function GET() {
  const cookieStore = cookies();
  const isAuthed = await isAuthorizedRequest(
    readAuthTokenFromCookies(cookieStore),
    cookieStore.get(LOCKED_COOKIE_NAME)?.value
  );
  if (!isAuthed) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { rows, richRecords } = await getAllSheetRows();
    const csvRows: string[][] =
      Array.isArray(richRecords) && richRecords.length > 0
        ? [
            [
              'Date',
              'ID',
              'Title',
              'Company',
              'Verified Location',
              'Work Mode',
              'Verified Salary',
              'Experience',
              'Score',
              'JD Read Status',
              'Expected Skills',
              'Missing Skills',
              'Match Reasons',
              'Gap / Risk',
              'Apply URL',
              'DM Draft',
              'Resume Angle',
              'Status',
            ],
            ...richRecords.map((rec) => {
              const clauses = rec.jdClauses;
              return [
                rec.date || '',
                rec.id || '',
                rec.title || '',
                rec.company || '',
                clauses?.verifiedLocation || rec.location || '',
                clauses?.workMode || '',
                clauses?.verifiedSalary || rec.salary || '',
                clauses?.requiredExperience || '',
                String(rec.score ?? 0),
                clauses?.jdReadStatus || '',
                (clauses?.expectedSkills || []).join(', '),
                (clauses?.missingExpectedSkills || []).join(', '),
                rec.reasons || '',
                rec.gap || '',
                rec.url || '',
                rec.dm || '',
                rec.resumeAngle || '',
                rec.status || 'NEW',
              ];
            }),
          ]
        : rows;

    const csvLines = csvRows.map((row) =>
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
