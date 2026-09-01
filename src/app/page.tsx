import { redirect } from 'next/navigation';

export default function RootPage() {
  // Authentication is checked once by the /home proxy. Avoid an extra
  // Supabase round trip on every initial visit to the app.
  redirect('/home');
}
