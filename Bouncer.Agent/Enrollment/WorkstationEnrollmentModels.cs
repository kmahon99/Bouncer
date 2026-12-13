using System;
using System.Collections.Generic;

namespace Bouncer.Enrollment;

public sealed record WorkstationSiteReview(string WorkplaceId, string WorkplaceName, string Status);

public sealed record WorkstationEnrollmentStatus(
    string InstallationId,
    bool Active,
    string EnrollmentStatus,
    IReadOnlyList<WorkstationSiteReview> SiteReviews);

public sealed record WorkstationEnrollmentResult(
    string InstallationId,
    WorkstationEnrollmentStatus Status,
    string? DeviceConnectionState = null,
    string? CheckedInAt = null,
    bool CredentialRotationRequired = false,
    IReadOnlyList<WorkstationIncident>? ActiveIncidents = null);

public sealed record WorkstationIncident(string IncidentId, string WorkplaceId, string WorkplaceName, string Title, string Instructions);

public sealed record WorkstationCheckInUpdate(
    string? CheckedInAt, bool WillRetry, IReadOnlyList<WorkstationIncident>? ActiveIncidents = null);

public sealed class WorkstationIncidentDisplay
{
    private DateTimeOffset? _lastVerifiedAt;
    public bool Verified { get; private set; }
    public IReadOnlyList<WorkstationIncident> Incidents { get; private set; } = Array.Empty<WorkstationIncident>();

    public void Observe(WorkstationCheckInUpdate update)
    {
        if (update.ActiveIncidents is null || !DateTimeOffset.TryParse(update.CheckedInAt, out var checkedAt))
        {
            Verified = false;
            return;
        }
        if (_lastVerifiedAt.HasValue && checkedAt <= _lastVerifiedAt.Value) return;
        _lastVerifiedAt = checkedAt;
        Incidents = update.ActiveIncidents;
        Verified = true;
    }
}
