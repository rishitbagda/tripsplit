/** One-tap UPI pay button for a settlement transfer. */

import { useEffect, useState } from "react";

export function UpiPayment({ href }: { href: string }) {
  const [qr, setQr] = useState<string>();

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 900px)");
    let active = true;

    function generateQr() {
      if (!desktop.matches) return;
      void import("qrcode")
        .then(({ toDataURL }) => toDataURL(href, { scale: 5 }))
        .then((image) => {
          if (active) setQr(image);
        })
        .catch(() => {
          if (active) setQr(undefined);
        });
    }

    generateQr();
    desktop.addEventListener("change", generateQr);
    return () => {
      active = false;
      desktop.removeEventListener("change", generateQr);
    };
  }, [href]);

  return (
    <div className="upi-payment">
      <div>
        <a className="button solid" href={href}>
          Pay via UPI
        </a>
        <p className="muted">The link opens your UPI app. TripSplit does not process payments.</p>
        <p className="muted">After paying, use Mark paid to record the payment.</p>
      </div>
      {qr && (
        <figure className="upi-qr">
          {/* The image is generated locally from the exact payment link. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr} alt="UPI payment QR code" width={144} height={144} />
          <figcaption>Scan with your UPI app</figcaption>
        </figure>
      )}
    </div>
  );
}
