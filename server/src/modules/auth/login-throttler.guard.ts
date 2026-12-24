import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { networkOf } from '../../common/network';

/** Limite les essais de connexion par connexion Internet (et non par adresse exacte : voir `networkOf`). */
@Injectable()
export class LoginThrottlerGuard extends ThrottlerGuard {
  protected override getTracker(request: { ip?: string }): Promise<string> {
    return Promise.resolve(networkOf(request.ip));
  }
}
