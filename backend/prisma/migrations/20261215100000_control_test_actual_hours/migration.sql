ALTER TABLE "ControlTest" ADD COLUMN "actualHours" DOUBLE PRECISION;
ALTER TABLE "ControlTest" ADD CONSTRAINT "ControlTest_actualHours_check"
    CHECK ("actualHours" >= 0 AND "actualHours" <= 10000);
