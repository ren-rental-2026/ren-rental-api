-- Production pagination and collection-order indexes.
CREATE INDEX "Customer_fullName_idx" ON "Customer"("fullName");
CREATE INDEX "Vehicle_active_make_model_id_idx" ON "Vehicle"("active", "make", "model", "id");
CREATE INDEX "Reservation_createdAt_id_idx" ON "Reservation"("createdAt", "id");
CREATE INDEX "Invoice_createdAt_id_idx" ON "Invoice"("createdAt", "id");
CREATE INDEX "PendingMoneyEntry_createdAt_id_idx" ON "PendingMoneyEntry"("createdAt", "id");
