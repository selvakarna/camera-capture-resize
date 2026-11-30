import "./globals.css";

export const metadata = {
  title: "Camera Capture & Resize",
  description: "Capture photo, resize to target KB/MB, and download",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
