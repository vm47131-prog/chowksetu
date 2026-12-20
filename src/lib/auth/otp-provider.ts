export interface OtpProvider {
  sendOtp(
    mobile: string,
    otp: string,
  ): Promise<{ delivered: boolean; devOtp?: string }>;
}

export class DevOtpProvider implements OtpProvider {
  async sendOtp(
    mobile: string,
    otp: string,
  ): Promise<{ delivered: boolean; devOtp?: string }> {
    if (process.env.NODE_ENV === "production") {
      return { delivered: false };
    }

    console.info(`[dev-otp] Mobile ending ${mobile.slice(-4)}: ${otp}`);
    return { delivered: true, devOtp: otp };
  }
}

export function getOtpProvider(): OtpProvider {
  const providerName = process.env.OTP_PROVIDER?.trim().toLowerCase() || "dev";
  if (providerName === "dev") return new DevOtpProvider();
  throw new Error(
    `OTP_PROVIDER "${providerName}" is not configured. Only "dev" is currently available.`,
  );
}
