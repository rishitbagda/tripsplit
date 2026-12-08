"use client";

/** Print-to-PDF button for the recap page; retitles the document for the duration of the print. */

export function RecapPrint({ name }: { name: string }) {
  function print() {
    const previous = document.title;
    document.title = `${name} - TripSplit recap`;
    const restore = () => {
      document.title = previous;
      window.removeEventListener("afterprint", restore);
    };
    window.addEventListener("afterprint", restore);
    window.print();
  }
  return (
    <button type="button" className="solid recap-print" onClick={print}>
      Download PDF
    </button>
  );
}
