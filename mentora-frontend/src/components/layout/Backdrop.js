/**
 * App-wide background, fixed behind every page: flat, with two hairline
 * vertical rails marking the content column (a quiet blueprint feel). Purely
 * decorative and pointer-transparent.
 */
export default function Backdrop() {
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 hidden lg:block">
      <div className="mx-auto h-full max-w-[1360px] border-x border-rail" />
    </div>
  );
}
