"use client";
/** Signs out and clears cached route pages (they contain addresses and gate codes). */
export function OpSignOut() {
  return (
    <form action="/auth/signout" method="post" onSubmit={() => {
      navigator.serviceWorker?.controller?.postMessage({ type: "clear" });
    }}>
      <button className="flex min-h-16 w-full items-center justify-center rounded-[16px] border-2 border-op-line text-lg font-bold">Sign out</button>
    </form>
  );
}
