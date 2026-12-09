using System;

namespace Bouncer.Enrollment;

public sealed class EnrollmentRequestException(string message) : Exception(message);
