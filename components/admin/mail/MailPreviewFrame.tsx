'use client';

// The email is rendered by the server, so this shows exactly what gets sent. A
// sandboxed frame keeps its links and styles from touching the admin page.
export default function MailPreviewFrame({ html, width = '100%', height = 640, title = 'Email preview' }: {
  html: string;
  width?: number | string;
  height?: number;
  title?: string;
}) {
  return (
    <div className="flex justify-center overflow-hidden bg-zibara-cream/5">
      <iframe
        title={title}
        data-testid="mail-preview-frame"
        sandbox=""
        srcDoc={html}
        style={{ width, height, border: 0, background: '#0a0806', maxWidth: '100%' }}
      />
    </div>
  );
}
