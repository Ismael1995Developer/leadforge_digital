// Tipos compartilhados para o e-commerce
export interface Product {
  id: number;
  name: string;
  slug: string;
  permalink: string;
  price: string;
  sale_price: string;
  regular_price: string;
  on_sale: boolean;
  stock_status: "instock" | "outofstock" | "onbackorder";
  categories: Array<{ id: number; name: string; slug: string }>;
  tags?: Array<{ id: number; name: string; slug: string }>;
  attributes?: Array<{ id: number; name: string; options: string[] }>;
  images: Array<{ src: string; alt: string }>;
  short_description: string;
  date_created?: string;
  meta_data: Array<{ key: string; value: string | number | boolean }>;
  rating?: number;
  stock_quantity?: number | null;
}

export interface Category {
  id: number;
  name: string;
  slug: string;
  count: number;
}
