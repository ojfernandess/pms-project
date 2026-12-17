import type { ReservationImportPayload } from "./reservation-import.types";

export const RESERVATION_IMPORT_EXAMPLE: ReservationImportPayload = {
  version: "1.0",
  exported_at: "2026-11-21T12:00:00.000Z",
  field_hints: {
    "reservations[].created_at":
      "Obrigatório no modelo: data/hora de criação da reserva (ISO 8601). Ex.: 2026-11-18T10:30:00.000Z",
    "reservations[].mapping.room_external_code":
      "Número ou código do quarto no PMS de origem; vincula por external_pms_code ou room_number (ex.: \"44\")",
    "reservations[].mapping.pricing_plan_external_code":
      "Código do tarifário no PMS de origem; vincula por Código externo (De/Para) em Planos ou cria \"Tarifário {código}\" na importação",
  },
  establishment: {
    id: "00000000-0000-0000-0000-000000000000",
    external_code: "HOTEL-DEMO",
  },
  inventory: {
    categories: [
      { external_code: "STD", name: "Standard", base_price: 250 },
    ],
    rooms: [{ external_code: "101", room_number: "101", category_external_code: "STD" }],
    pricing_plans: [{ external_code: "BAR", name: "Melhor tarifa disponível" }],
  },
  reservations: [
    {
      external_id: "PMS-ORIGEM-1001",
      reservation_code: "ABC12345",
      identification_number: "1001",
      status: "confirmed",
      payment_status: "paid",
      channel: "import",
      created_at: "2026-11-18T10:30:00.000Z",
      checkin_date: "2026-12-10",
      checkout_date: "2026-12-12",
      checkin_time: "14:00",
      checkout_time: "12:00",
      adults: 2,
      children: 0,
      total_amount: 500.0,
      paid_amount: 500.0,
      notes: "Reserva de exemplo para importação",
      mapping: {
        building_external_code: "B1",
        category_external_code: "STD",
        room_external_code: "101",
        pricing_plan_external_code: "BAR",
      },
      financial_responsible: {
        full_name: "Maria Silva",
        email: "maria.silva@example.com",
        phone: "+5511999990001",
        document_type: "cpf",
        document_number: "12345678901",
        city: "São Paulo",
        state: "SP",
        country: "Brasil",
      },
      guest: {
        full_name: "João Silva",
        email: "joao.silva@example.com",
        phone: "+5511999990002",
        document_type: "cpf",
        document_number: "98765432100",
        nationality: "Brasileira",
      },
      checkin: {
        completed: true,
        locator: "ABC12345",
        guests: [
          {
            name: "João Silva",
            document_type: "cpf",
            document_number: "98765432100",
            is_main_guest: true,
            email: "joao.silva@example.com",
          },
          {
            name: "Ana Silva",
            document_type: "cpf",
            document_number: "11122233344",
            is_main_guest: false,
          },
        ],
      },
      payments: [
        {
          amount: 500.0,
          payment_method: "pix",
          payment_date: "2026-11-20T15:30:00.000Z",
          notes: "Pagamento integral",
        },
      ],
    },
  ],
};
