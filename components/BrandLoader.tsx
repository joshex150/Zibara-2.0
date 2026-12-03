import PageLoadingState from './PageLoadingState';
import ZibaraPlaceholder from './ZibaraPlaceholder';

interface BrandLoaderProps {
  label?: string;
  sublabel?: string;
  tone?: 'espresso' | 'crimson' | 'olive' | 'deep';
  variant?: 'hero' | 'default' | 'compact';
  fullScreen?: boolean;
  className?: string;
}

export default function BrandLoader({
  label = 'Loading',
  sublabel = 'ZIBARASTUDIO',
  tone = 'deep',
  variant = 'compact',
  fullScreen = true,
  className = 'w-40 md:w-56',
}: BrandLoaderProps) {
  // The full-screen loader is the shared route loader, so every loading
  // screen on the site is the same element and swaps without a flicker.
  if (fullScreen) return <PageLoadingState label={`Loading ${label}`.trim()} />;

  return (
    <div className={`${className} aspect-[4/5] animate-pulse motion-reduce:animate-none`}>
      <ZibaraPlaceholder
        label={label}
        sublabel={sublabel}
        tone={tone}
        variant={variant}
        className="w-full h-full rounded-sm border border-zibara-cream/10"
      />
    </div>
  );
}
