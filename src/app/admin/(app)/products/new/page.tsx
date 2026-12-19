import { requireStaff } from "@/lib/auth";
import { ProductForm } from "../ProductForm";

export const metadata = { title: "New product" };

export default async function NewProductPage() {
  await requireStaff();
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">New product</h1>
      <ProductForm />
    </div>
  );
}
