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
    bool CredentialRotationRequired = false);
