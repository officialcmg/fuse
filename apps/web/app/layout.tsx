import "@fontsource-variable/dm-sans";
import "@fontsource-variable/manrope";
import "./style.css";
import { PageAnalytics } from "./analytics";
export const metadata = {
  title: "Fuse • Stellar payments",
  description: "Combine your Stellar balances into one exact payment.",
};
export default function Root({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <PageAnalytics />
      </body>
    </html>
  );
}
