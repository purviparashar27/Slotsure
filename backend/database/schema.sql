CREATE TABLE IF NOT EXISTS users (
    id            INT          NOT NULL AUTO_INCREMENT,
    full_name     VARCHAR(100) NOT NULL,
    email         VARCHAR(150) NOT NULL,
    phone         VARCHAR(15)  NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role          ENUM('visitor','provider') NOT NULL DEFAULT 'visitor',
    is_active     BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_users_email (email),
    UNIQUE KEY uq_users_phone (phone),
    CONSTRAINT chk_users_phone CHECK (phone REGEXP '^[6-9][0-9]{9}$')
);

CREATE TABLE IF NOT EXISTS providers (
    id                    INT               NOT NULL AUTO_INCREMENT,
    user_id               INT               NOT NULL,
    name                  VARCHAR(150)      NOT NULL,
    provider_type         ENUM('clinic','diagnostic_lab','government_office','other') NOT NULL,
    address               TEXT              NOT NULL,
    city                  VARCHAR(100)      NOT NULL,
    pincode               VARCHAR(10)       NOT NULL,
    contact_phone         VARCHAR(15)       NULL,
    advance_booking_days  TINYINT UNSIGNED  NOT NULL DEFAULT 7,
    cancel_cutoff_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 60,
    is_active             BOOLEAN           NOT NULL DEFAULT TRUE,
    created_at            DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at            DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_providers_user (user_id),
    INDEX idx_providers_search (is_active, city, provider_type),
    CONSTRAINT fk_providers_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS services (
    id                INT               NOT NULL AUTO_INCREMENT,
    provider_id       INT               NOT NULL,
    name              VARCHAR(120)      NOT NULL,
    description       TEXT              NULL,
    slot_duration_min SMALLINT UNSIGNED NOT NULL,
    capacity_per_slot SMALLINT UNSIGNED NOT NULL DEFAULT 1,
    is_active         BOOLEAN           NOT NULL DEFAULT TRUE,
    created_at        DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_service_name (provider_id, name),
    CONSTRAINT chk_service_duration CHECK (slot_duration_min BETWEEN 5 AND 240),
    CONSTRAINT chk_service_capacity CHECK (capacity_per_slot BETWEEN 1 AND 50),
    CONSTRAINT fk_services_provider FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS schedules (
    id          INT     NOT NULL AUTO_INCREMENT,
    service_id  INT     NOT NULL,
    day_of_week TINYINT NOT NULL,
    open_time   TIME    NOT NULL,
    close_time  TIME    NOT NULL,

    PRIMARY KEY (id),
    UNIQUE KEY uq_schedule_session (service_id, day_of_week, open_time),
    CONSTRAINT chk_schedule_day  CHECK (day_of_week BETWEEN 0 AND 6),
    CONSTRAINT chk_schedule_time CHECK (open_time < close_time),
    CONSTRAINT fk_schedules_service FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS slots (
    id           INT               NOT NULL AUTO_INCREMENT,
    service_id   INT               NOT NULL,
    slot_date    DATE              NOT NULL,
    start_time   TIME              NOT NULL,
    end_time     TIME              NOT NULL,
    capacity     SMALLINT UNSIGNED NOT NULL,
    booked_count SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    status       ENUM('open','closed') NOT NULL DEFAULT 'open',

    PRIMARY KEY (id),
    UNIQUE KEY uq_slot (service_id, slot_date, start_time),
    INDEX idx_slot_lookup (service_id, slot_date, status),
    CONSTRAINT chk_slot_count CHECK (booked_count <= capacity),
    CONSTRAINT fk_slots_service FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS appointments (
    id            INT          NOT NULL AUTO_INCREMENT,
    booking_ref   VARCHAR(20)  NOT NULL,
    slot_id       INT          NOT NULL,
    user_id       INT          NULL,
    visitor_name  VARCHAR(100) NOT NULL,
    visitor_phone VARCHAR(15)  NULL,
    token_number  INT UNSIGNED NOT NULL,
    source        ENUM('online','walk_in') NOT NULL DEFAULT 'online',
    status        ENUM('booked','completed','cancelled','no_show') NOT NULL DEFAULT 'booked',
    cancelled_by  ENUM('visitor','provider') NULL,
    cancel_reason VARCHAR(255) NULL,
    created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_appt_ref (booking_ref),
    UNIQUE KEY uq_appt_token (slot_id, token_number),
    INDEX idx_appt_slot_status (slot_id, status),
    INDEX idx_appt_user (user_id, created_at),
    CONSTRAINT chk_appt_owner CHECK (user_id IS NOT NULL OR source = 'walk_in'),
    CONSTRAINT fk_appt_slot FOREIGN KEY (slot_id) REFERENCES slots(id) ON DELETE RESTRICT,
    CONSTRAINT fk_appt_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT
);
