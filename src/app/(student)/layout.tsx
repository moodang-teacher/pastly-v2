export default function StudentLayout({ children }: { children: React.ReactNode }) {
  // /home and /quiz are already protected by src/proxy.ts. Repeating getUser()
  // here adds a full external auth request before every student page render.
  return <>{children}</>;
}
