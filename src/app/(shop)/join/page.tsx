import { JoinForm } from "./JoinForm";

export const metadata = { title: "New arrivals on WhatsApp" };

export default async function JoinPage({ searchParams }: { searchParams: Promise<{ ref?: string }> }) {
  const { ref } = await searchParams;
  return (
    <div className="mx-auto max-w-md space-y-5 py-4">
      <div className="text-center">
        <h1 className="text-2xl font-bold">Be first to see new arrivals</h1>
        <p className="mt-2 text-gray-700">
          We&apos;ll WhatsApp you photos of new party, bridal and Eid pieces as they land — usually a few times a month.
        </p>
      </div>
      <JoinForm refTag={ref ?? ""} />
    </div>
  );
}
