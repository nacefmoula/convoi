import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Roles } from '../../common/auth/decorators';
import { CostFuelService } from './cost-fuel.service';
import { CostMarginsService } from './cost-margins.service';
import { CostOverviewService } from './cost-overview.service';
import { CostSettingsService, YearPack } from './cost-settings.service';
import { CostSheetsService } from './cost-sheets.service';
import { CostSimulatorService } from './cost-simulator.service';
import { CostTripsService, DISCLAIMER } from './cost-trips.service';
import {
  AddFuelPriceDto,
  ContributionQueryDto,
  CreateContributionDto,
  CreateTravelRateDto,
  DuplicateYearDto,
  ListCalculationsDto,
  SimulateDto,
  TripDto,
  UpdateContributionDto,
  UpdateDriverSheetDto,
  UpdateTravelRateDto,
  UpdateVehicleSheetDto,
  UpdateYearSettingsDto,
  YearQueryDto,
} from './cost.dto';

/**
 * Prix de revient : salaires et marges, donc SUPER_ADMIN (toujours admis) et COMPTA seulement.
 * Toute modification est écrite dans AuditLog.
 */
@ApiTags('cost')
@ApiBearerAuth()
@Roles(Role.COMPTA)
@Controller('cost')
export class CostController {
  constructor(
    private readonly settings: CostSettingsService,
    private readonly sheets: CostSheetsService,
    private readonly fuel: CostFuelService,
    private readonly trips: CostTripsService,
    private readonly overviewService: CostOverviewService,
    private readonly marginsService: CostMarginsService,
    private readonly simulator: CostSimulatorService,
  ) {}

  /** Camions, remorques, conducteurs avec leurs coûts, et tableau de bord (au km et par jour). */
  @Get('overview')
  overview(@Query() { year }: YearQueryDto) {
    return this.overviewService.overview(year);
  }

  /** Marge par client, à partir des devis reliés à un calcul de trajet. */
  @Get('margins')
  margins() {
    return this.marginsService.byClient();
  }

  /** Simulateur « et si » : recalcule le coût au km et celui d'un trajet type, sans rien enregistrer. */
  @Post('simulate')
  @HttpCode(200)
  simulate(@Body() dto: SimulateDto) {
    return this.simulator.simulate(dto);
  }

  // ---------- Paramètres de l'année ----------
  @Get('settings')
  async years() {
    return { disclaimer: DISCLAIMER, years: await this.settings.years() };
  }

  @Get('settings/:year')
  async year(@Param('year', ParseIntPipe) year: number): Promise<YearPack & { disclaimer: string }> {
    return { disclaimer: DISCLAIMER, ...(await this.settings.pack(year)) };
  }

  @Put('settings/:year')
  setYear(@Param('year', ParseIntPipe) year: number, @Body() dto: UpdateYearSettingsDto, @CurrentUser() actor: AuthUser) {
    return this.settings.updateYear(year, dto, actor);
  }

  /** Copie les paramètres, cotisations et barème vers l'année suivante (ou `targetYear`), à revérifier. */
  @Post('settings/:year/duplicate')
  @HttpCode(201)
  duplicate(@Param('year', ParseIntPipe) year: number, @Body() dto: DuplicateYearDto, @CurrentUser() actor: AuthUser) {
    return this.settings.duplicate(year, dto.targetYear, actor);
  }

  /** Valide d'un coup les taux « à vérifier » de l'année (paramètres, cotisations, barème). */
  @Post('settings/:year/verify')
  @HttpCode(200)
  verify(@Param('year', ParseIntPipe) year: number, @CurrentUser() actor: AuthUser) {
    return this.settings.verifyYear(year, actor);
  }

  // ---------- Cotisations patronales ----------
  @Get('contributions')
  contributions(@Query() { year }: ContributionQueryDto) {
    return this.settings.contributions(year ?? this.settings.currentYear());
  }

  @Post('contributions')
  createContribution(@Body() dto: CreateContributionDto, @CurrentUser() actor: AuthUser) {
    return this.settings.createContribution(dto, actor);
  }

  @Put('contributions/:id')
  updateContribution(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateContributionDto, @CurrentUser() actor: AuthUser) {
    return this.settings.updateContribution(id, dto, actor);
  }

  @Delete('contributions/:id')
  @HttpCode(204)
  deleteContribution(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.settings.deleteContribution(id, actor);
  }

  // ---------- Barème des frais de route ----------
  @Get('travel-rates')
  travelRates(@Query() { year }: YearQueryDto) {
    return this.settings.travelRates(year ?? this.settings.currentYear());
  }

  @Post('travel-rates')
  createTravelRate(@Body() dto: CreateTravelRateDto, @CurrentUser() actor: AuthUser) {
    return this.settings.createTravelRate(dto, actor);
  }

  @Put('travel-rates/:id')
  updateTravelRate(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTravelRateDto, @CurrentUser() actor: AuthUser) {
    return this.settings.updateTravelRate(id, dto, actor);
  }

  @Delete('travel-rates/:id')
  @HttpCode(204)
  deleteTravelRate(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.settings.deleteTravelRate(id, actor);
  }

  // ---------- Fiches coûts : camions, remorques, conducteurs ----------
  @Get('trucks/:id')
  truck(@Param('id', ParseUUIDPipe) id: string, @Query() { year }: YearQueryDto) {
    return this.sheets.vehicle('truck', id, year);
  }

  @Put('trucks/:id')
  setTruck(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateVehicleSheetDto, @CurrentUser() actor: AuthUser) {
    return this.sheets.saveVehicle('truck', id, dto, actor);
  }

  @Get('trailers/:id')
  trailer(@Param('id', ParseUUIDPipe) id: string, @Query() { year }: YearQueryDto) {
    return this.sheets.vehicle('trailer', id, year);
  }

  @Put('trailers/:id')
  setTrailer(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateVehicleSheetDto, @CurrentUser() actor: AuthUser) {
    return this.sheets.saveVehicle('trailer', id, dto, actor);
  }

  @Get('drivers/:id')
  driver(@Param('id', ParseUUIDPipe) id: string, @Query() { year }: YearQueryDto) {
    return this.sheets.driver(id, year);
  }

  @Put('drivers/:id')
  setDriver(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateDriverSheetDto, @CurrentUser() actor: AuthUser) {
    return this.sheets.saveDriver(id, dto, actor);
  }

  // ---------- Carburant ----------
  @Get('fuel')
  fuelOverview() {
    return this.fuel.overview();
  }

  /** Saisie manuelle (prix de la carte carburant) : ajoute une ligne à l'historique. */
  @Post('fuel')
  addFuel(@Body() dto: AddFuelPriceDto, @CurrentUser() actor: AuthUser) {
    return this.fuel.add(dto, actor);
  }

  /**
   * Bouton « actualiser » : relève le prix moyen du gazole sur le site officiel (zone des paramètres + France).
   * Répond toujours 200 : si la source ne répond pas, `ok` vaut false et la dernière valeur reste utilisée.
   */
  @Post('fuel/refresh')
  @HttpCode(200)
  async refreshFuel(@CurrentUser() actor: AuthUser) {
    const results = await this.fuel.refresh(actor);
    return { ok: results.every((r) => r.ok), results, fuel: await this.fuel.overview() };
  }

  // ---------- Calcul de trajet ----------
  /** Calcule sans rien enregistrer. */
  @Post('trip/compute')
  @HttpCode(200)
  compute(@Body() dto: TripDto) {
    return this.trips.compute(dto);
  }

  @Get('calculations')
  calculations(@Query() query: ListCalculationsDto) {
    return this.trips.list(query);
  }

  /** Calcule et enregistre, figé. */
  @Post('calculations')
  save(@Body() dto: TripDto, @CurrentUser() actor: AuthUser) {
    return this.trips.save(dto, actor);
  }

  @Get('calculations/:id')
  calculation(@Param('id', ParseUUIDPipe) id: string) {
    return this.trips.get(id);
  }

  @Delete('calculations/:id')
  @HttpCode(204)
  deleteCalculation(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.trips.remove(id, actor);
  }
}
