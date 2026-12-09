import { redirect } from 'next/navigation';

export default function DigestRedirectPage() {
  redirect('/admin/tracker?tab=review');
}
