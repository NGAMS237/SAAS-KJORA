import { getActiveAuthorization } from "@/core/authorization/server";
import { UUID_PATTERN } from "@/modules/properties/model";
import { getTenantFinancialDetail } from "@/modules/finance/server";
import { getTenantDetail } from "@/modules/tenancy/server";
import { earliestRentChangeDate } from "@/modules/tenancy/rent-dates";
import { getPayments } from "@/modules/payments/server";
import { MissingTenancyResource, TenantDetailView } from "@/modules/tenancy/views";
import { getFinancialDocuments } from "@/modules/documents/server";
import { getPortalAccessStatus } from "@/tenant-portal/server";

export default async function TenantPage({ params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = await params;
  const authorization = await getActiveAuthorization();
  if (!authorization?.capabilities.includes("tenant.view") || !UUID_PATTERN.test(tenantId)) return <MissingTenancyResource />;
  const canViewFinancial = authorization.capabilities.includes("due.view");
  const canViewPayments = authorization.capabilities.includes("payment.view");
  const canViewDocuments = authorization.capabilities.includes("due.view") || authorization.capabilities.includes("receipt.view");
  const canManagePortal = authorization.capabilities.includes("tenant_portal.manage");
  const [tenant, financial, payments, documents, portalAccess] = await Promise.all([
    getTenantDetail(authorization.organizationId, tenantId),
    canViewFinancial ? getTenantFinancialDetail(authorization.organizationId, tenantId) : Promise.resolve(null),
    canViewPayments ? getPayments(authorization.organizationId, { tenantId }) : Promise.resolve(null),
    canViewDocuments ? getFinancialDocuments(authorization.organizationId, { tenantId }) : Promise.resolve(null),
    canManagePortal ? getPortalAccessStatus(tenantId) : Promise.resolve(null),
  ]);
  if (!tenant) return <MissingTenancyResource />;
  const currentLeaseId = tenant.leases.find((lease) => lease.status === "active")?.id ?? null;
  const nextPeriodStart = currentLeaseId ? earliestRentChangeDate((financial?.dues ?? []).filter((due) => due.leaseId === currentLeaseId)) : null;
  return <TenantDetailView tenant={tenant} canManage={authorization.capabilities.includes("tenant.manage")} canManageLease={authorization.capabilities.includes("lease.manage")} nextPeriodStart={nextPeriodStart} financial={financial} payments={payments} canRecordPayment={authorization.capabilities.includes("payment.record")} documents={documents} canShareDocuments={authorization.capabilities.includes("receipt.share")} emailDeliveryEnabled={process.env.KJORA_FINANCIAL_EMAIL_DELIVERY_ENABLED === "true"} canManagePortal={canManagePortal} portalAccess={portalAccess} />;
}
