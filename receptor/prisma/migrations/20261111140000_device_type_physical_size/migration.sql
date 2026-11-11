-- Physical size of a device type's display surface, in metres
ALTER TABLE "DeviceType" ADD COLUMN "widthM" REAL;
ALTER TABLE "DeviceType" ADD COLUMN "heightM" REAL;
