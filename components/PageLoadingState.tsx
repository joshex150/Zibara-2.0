import ZibaraPlaceholder from './ZibaraPlaceholder';

type PageLoadingStateProps = {
  label?: string;
};

export default function PageLoadingState({
  label = 'Loading page',
}: PageLoadingStateProps) {
  return (
    <div
      className="min-h-[100svh] flex-1 bg-zibara-black"
      data-page-loader
      role="status"
      aria-live="polite"
      aria-label={label}
    >
      {/* Fixed overlay keeps the loader perfectly centered and viewport-sized
          from the first paint, independent of header/footer layout. The
          view-transition-name detaches it from the root cross-fade so it stays
          fully opaque during route transitions (see globals.css). */}
      <div
        className="fixed inset-0 z-[80] flex items-center justify-center bg-zibara-black px-4"
        style={{ viewTransitionName: 'page-loader' }}
      >
        <div className="w-40 md:w-56 aspect-[4/5] animate-pulse motion-reduce:animate-none">
          <ZibaraPlaceholder
            label="Loading"
            sublabel="ZIBARASTUDIO"
            tone="deep"
            variant="compact"
            className="w-full h-full border border-zibara-cream/10"
          />
        </div>
        <span className="sr-only">{label}</span>
      </div>
    </div>
  );
}
