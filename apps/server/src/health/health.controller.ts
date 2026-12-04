import { Controller, Get } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PlugnmeetService } from '../plugnmeet/plugnmeet.service';

@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly plugnmeet: PlugnmeetService,
  ) {}

  @Get()
  async health() {
    const db = await this.checkDb();
    const plugnmeet = await this.plugnmeet.checkConfigured();
    return {
      status: 'ok',
      db,
      plugnmeet,
      time: new Date().toISOString(),
    };
  }

  private async checkDb(): Promise<'up' | 'down'> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return 'up';
    } catch {
      return 'down';
    }
  }
}
